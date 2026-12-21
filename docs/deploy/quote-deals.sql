-- ============================================================
-- CRM — cotizaciones y negocios
-- Migration 104.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/quote-deals.sql 104
--
-- HOW TO APPLY
--   1. Supabase Cloud -> SQL Editor -> New query.
--   2. Paste this whole file and run it.
--   3. THEN deploy the new app code (merge to main + redeploy).
--
-- Order matters, and this way round is the safe one: every change here
-- is additive (new tables, new columns with defaults), so the code
-- currently running in production keeps working against the new schema.
-- Deploying first would instead point the new code at tables that do
-- not exist yet.
--
-- Safe to re-run: tables use CREATE TABLE IF NOT EXISTS, columns use
-- ADD COLUMN IF NOT EXISTS, constraints and policies are dropped before
-- being recreated, and functions use CREATE OR REPLACE.
--
-- IF THE EDITOR STILL REPORTS A SYNTAX ERROR
--   It is splitting the script into statements and getting it wrong, not
--   objecting to the SQL. Run the file one section at a time: each
--   `-- ####` banner below starts a migration, and they are independent
--   in that order. The apostrophes in comments that caused this once
--   already are rewritten by the generator (see sanitize-comments.py).
-- ============================================================


-- ############################################################
-- ##  104_quote_deals.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 104_quote_deals
--
-- De cotización a venta.
--
--   1. Aceptar una cotización enviada crea o actualiza el negocio abierto del
--      contacto: su importe pasa a ser la suma de las cotizaciones aceptadas
--      enlazadas a él.
--   2. Deshacer la aceptación lo recalcula o devuelve el importe anterior.
--   3. `quote_products_note`: resumen de productos de un negocio, para
--      precargar la nota de la venta.
--
-- No cierra negocios: ganar o perder sigue siendo cosa del embudo.
--
-- Se aplica ANTES de desplegar; la aplicación anterior no usa nada de esto.
-- Necesita la migración de cotizaciones. Idempotente. Ejecutar en una
-- transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS deal_previous_value numeric(12,2),
  ADD COLUMN IF NOT EXISTS deal_created boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.quotes.deal_previous_value IS
  'Importe que tenía el negocio justo antes de aceptar esta cotización. Para deshacer.';
COMMENT ON COLUMN public.quotes.deal_created IS
  'El negocio se creó al aceptar esta cotización.';

-- Embudo y etapa donde nace el negocio de una cotización aceptada cuando el
-- contacto no tiene ninguno abierto: el embudo más antiguo de la empresa y, en
-- él, la etapa que hace de Cotizando si los embudos tienen papeles; si no, la
-- primera en la que un negocio puede estar abierto. Pregunta al catálogo si
-- existe `pipeline_stages.role` para valer antes y después de esa columna.
CREATE OR REPLACE FUNCTION public.quote_deal_stage(
  p_account uuid, OUT o_pipeline uuid, OUT o_stage uuid
) LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  SELECT p.id INTO o_pipeline FROM public.pipelines p
    WHERE p.account_id = p_account ORDER BY p.created_at NULLS LAST, p.id LIMIT 1;
  IF o_pipeline IS NULL THEN RETURN; END IF;

  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a
             WHERE a.attrelid = 'public.pipeline_stages'::regclass AND a.attname = 'role' AND NOT a.attisdropped) THEN
    EXECUTE $q$
      SELECT s.id FROM public.pipeline_stages s
      WHERE s.pipeline_id = $1 AND s.role IS DISTINCT FROM 'won' AND s.role IS DISTINCT FROM 'lost'
      ORDER BY (s.role = 'quoting') DESC NULLS LAST, s.position, s.id LIMIT 1
    $q$ INTO o_stage USING o_pipeline;
  ELSE
    SELECT s.id INTO o_stage FROM public.pipeline_stages s
      WHERE s.pipeline_id = o_pipeline ORDER BY s.position, s.id LIMIT 1;
  END IF;
END;
$$;

-- Importe del negocio = suma de sus cotizaciones aceptadas. No toca un negocio
-- cerrado ni mezcla monedas.
CREATE OR REPLACE FUNCTION public.sync_quote_deal(p_account uuid, p_deal uuid) RETURNS void
LANGUAGE sql SET search_path = '' AS $$
  UPDATE public.deals d
  SET value = t.total, currency = t.currency, updated_at = now()
  FROM (
    SELECT sum(q.total) AS total, min(q.currency) AS currency, count(DISTINCT q.currency) AS currencies
    FROM public.quotes q
    WHERE q.account_id = p_account AND q.deal_id = p_deal AND q.status = 'accepted'
  ) t
  WHERE d.id = p_deal AND d.account_id = p_account
    AND coalesce(d.status, 'open') NOT IN ('won', 'lost')
    AND t.currencies = 1 AND t.total <= 9999999999.99;
$$;

-- Resumen «2 × Polo básico M, 1 × Gorra» de las cotizaciones aceptadas de un
-- negocio, hasta 300 caracteres. Corre con la sesión de quien pregunta.
CREATE OR REPLACE FUNCTION public.quote_products_note(p_deal uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT left(string_agg(
    rtrim(to_char(l.quantity, 'FM999999990.999'), '.') || ' × ' || l.name,
    ', ' ORDER BY q.accepted_at, q.id, l.position), 300)
  FROM public.quotes q JOIN public.quote_lines l ON l.quote_id = q.id
  WHERE q.deal_id = p_deal AND q.status = 'accepted';
$$;

-- Acepta una cotización enviada. Repetirla no hace nada. Devuelve:
--   { quote_id, deal_id, deal: ’created’ | ’updated’ | ’currency_mismatch’ |
--     ’no_pipeline’ | ’no_contact’, deal_value, currency }
CREATE OR REPLACE FUNCTION public.accept_quote(p_account uuid, p_quote uuid, p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v public.quotes%ROWTYPE;
  v_deal public.deals%ROWTYPE;
  v_pipeline uuid;
  v_stage uuid;
  v_outcome text := 'updated';
  v_created boolean := false;
  v_zone text;
BEGIN
  SELECT * INTO v FROM public.quotes WHERE id = p_quote AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'quote_not_found'; END IF;
  IF v.status = 'accepted' THEN
    RETURN jsonb_build_object('quote_id', v.id, 'deal_id', v.deal_id, 'deal', 'updated',
      'deal_value', (SELECT d.value FROM public.deals d WHERE d.id = v.deal_id), 'currency', v.currency);
  END IF;
  IF v.status <> 'sent' THEN RAISE EXCEPTION 'quote_not_sent'; END IF;

  IF v.contact_id IS NULL THEN
    UPDATE public.quotes SET status = 'accepted', accepted_at = now(), accepted_by = p_user,
      revision = revision + 1, updated_at = now() WHERE id = p_quote;
    RETURN jsonb_build_object('quote_id', v.id, 'deal_id', NULL, 'deal', 'no_contact',
      'deal_value', NULL, 'currency', v.currency);
  END IF;

  -- Una operación de negocio a la vez por contacto: la misma llave que usan
  -- los botones de estado del chat, para no crear dos negocios a la vez.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('deal:' || v.contact_id::text, 0));
  -- Quién actúa, para el aviso «te asignaron un negocio».
  PERFORM set_config('wacrm.deal_actor', coalesce(p_user::text, ''), true);

  SELECT * INTO v_deal FROM public.deals d
    WHERE d.id = v.deal_id AND d.account_id = p_account
      AND coalesce(d.status, 'open') NOT IN ('won', 'lost')
    FOR UPDATE;
  IF NOT FOUND THEN
    SELECT * INTO v_deal FROM public.deals d
      WHERE d.account_id = p_account AND d.contact_id = v.contact_id
        AND coalesce(d.status, 'open') NOT IN ('won', 'lost')
      ORDER BY d.updated_at DESC NULLS LAST, d.id LIMIT 1
      FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    SELECT s.o_pipeline, s.o_stage INTO v_pipeline, v_stage FROM public.quote_deal_stage(p_account) s;
    IF v_stage IS NULL THEN
      UPDATE public.quotes SET status = 'accepted', accepted_at = now(), accepted_by = p_user,
        revision = revision + 1, updated_at = now() WHERE id = p_quote;
      RETURN jsonb_build_object('quote_id', v.id, 'deal_id', NULL, 'deal', 'no_pipeline',
        'deal_value', NULL, 'currency', v.currency);
    END IF;
    SELECT a.timezone INTO v_zone FROM public.accounts a WHERE a.id = p_account;
    INSERT INTO public.deals
      (account_id, user_id, pipeline_id, stage_id, contact_id, conversation_id, title, value, currency, status, assigned_to)
    VALUES
      (p_account, p_user, v_pipeline, v_stage, v.contact_id, v.conversation_id,
       left(coalesce(nullif(btrim(v.customer_name), ''), '—') || ' · ' ||
            to_char(now() AT TIME ZONE v_zone, 'YYYY-MM-DD'), 200),
       0, v.currency, 'open',
       (SELECT p.id FROM public.profiles p WHERE p.user_id = p_user AND p.account_id = p_account))
    RETURNING * INTO v_deal;
    v_created := true;
    v_outcome := 'created';
  ELSIF public.currency_code(v_deal.currency) <> v.currency AND v_deal.value <> 0 THEN
    v_outcome := 'currency_mismatch';
  END IF;

  IF v_outcome = 'currency_mismatch' THEN
    -- Otra moneda: la cotización queda aceptada y sin negocio. El importe del
    -- negocio no se toca y lo corrige una persona.
    UPDATE public.quotes SET status = 'accepted', accepted_at = now(), accepted_by = p_user,
      deal_id = NULL, revision = revision + 1, updated_at = now()
    WHERE id = p_quote;
    RETURN jsonb_build_object('quote_id', v.id, 'deal_id', v_deal.id, 'deal', v_outcome,
      'deal_value', v_deal.value, 'currency', v.currency);
  END IF;

  -- `deal_previous_value` es siempre el importe de antes de la primera
  -- cotización aceptada de este negocio: lo hereda de las que ya lo estén.
  UPDATE public.quotes SET status = 'accepted', accepted_at = now(), accepted_by = p_user,
    deal_id = v_deal.id,
    deal_previous_value = coalesce((
      SELECT q2.deal_previous_value FROM public.quotes q2
      WHERE q2.account_id = p_account AND q2.deal_id = v_deal.id AND q2.status = 'accepted' AND q2.id <> p_quote
      ORDER BY q2.accepted_at, q2.id LIMIT 1), v_deal.value),
    deal_created = v_created,
    revision = revision + 1, updated_at = now()
  WHERE id = p_quote;

  PERFORM public.sync_quote_deal(p_account, v_deal.id);

  RETURN jsonb_build_object('quote_id', v.id, 'deal_id', v_deal.id, 'deal', v_outcome,
    'deal_value', (SELECT d.value FROM public.deals d WHERE d.id = v_deal.id), 'currency', v.currency);
END;
$$;

-- Deshace una aceptación: la cotización vuelve a `sent`. Si su negocio sigue
-- abierto, su importe vuelve a ser la suma de las aceptadas que queden o, si
-- no queda ninguna, el que tenía antes. Con el negocio ya cerrado no se deshace.
CREATE OR REPLACE FUNCTION public.unaccept_quote(p_account uuid, p_quote uuid, p_user uuid)
RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v public.quotes%ROWTYPE;
  v_deal public.deals%ROWTYPE;
BEGIN
  SELECT * INTO v FROM public.quotes WHERE id = p_quote AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'quote_not_found'; END IF;
  IF v.status <> 'accepted' THEN RAISE EXCEPTION 'quote_not_accepted'; END IF;

  IF v.deal_id IS NOT NULL THEN
    SELECT * INTO v_deal FROM public.deals d WHERE d.id = v.deal_id AND d.account_id = p_account FOR UPDATE;
    IF FOUND AND coalesce(v_deal.status, 'open') IN ('won', 'lost') THEN
      RAISE EXCEPTION 'quote_deal_closed';
    END IF;
  END IF;

  UPDATE public.quotes SET status = 'sent', accepted_at = NULL, accepted_by = NULL,
    revision = revision + 1, updated_at = now()
  WHERE id = p_quote;

  IF v_deal.id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.quotes q
               WHERE q.account_id = p_account AND q.deal_id = v_deal.id AND q.status = 'accepted') THEN
      PERFORM public.sync_quote_deal(p_account, v_deal.id);
    ELSE
      UPDATE public.deals SET value = coalesce(v.deal_previous_value, 0), updated_at = now()
      WHERE id = v_deal.id AND account_id = p_account;
    END IF;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.quote_deal_stage(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_quote_deal(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.quote_products_note(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.accept_quote(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.unaccept_quote(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_deal_stage(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.sync_quote_deal(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.quote_products_note(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.accept_quote(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.unaccept_quote(uuid, uuid, uuid) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('104', 'supabase/migrations/104_quote_deals.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  REGISTRO DE APLICACION  (P0-SEC-07)
-- ############################################################

-- Deja constancia de que este bundle se aplicó, para que
-- docs/deploy/check-applied.sql pueda responder "que le falta a este
-- proyecto" sin deducirlo del esquema.
--
-- Una fila por MIGRACION, no por bundle: los bundles se solapan
-- (full-install contiene todas), asi que registrar por archivo haria
-- imposible saber si una migracion concreta esta puesta.
--
-- ON CONFLICT DO NOTHING: reejecutar no duplica filas ni reescribe la
-- fecha. La primera aplicacion es el dato con valor; la repeticion no.
CREATE TABLE IF NOT EXISTS public.schema_release (
  version TEXT PRIMARY KEY,
  bundle TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  applied_by TEXT NOT NULL DEFAULT current_user
);
ALTER TABLE public.schema_release ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.schema_release FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.schema_release TO service_role;

INSERT INTO public.schema_release (version, bundle) VALUES
  ('104', 'docs/deploy/quote-deals.sql')
ON CONFLICT (version) DO NOTHING;
