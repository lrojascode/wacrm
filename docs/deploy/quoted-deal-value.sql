-- ============================================================
-- CRM — importe cotizado en el embudo
-- Migration 108.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/quoted-deal-value.sql 108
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
-- ##  108_quoted_deal_value.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 108_quoted_deal_value
--
-- El embudo cuenta lo cotizado.
--
--   1. `deals.quoted_value`: el importe que puso una cotización enviada. El
--      importe del negocio sigue siendo el de la cotización mientras los dos
--      coincidan; si una persona lo cambia, deja de tocarse.
--   2. `sync_quoted_deal`: el negocio abierto toma el total de su última
--      cotización enviada. Con alguna aceptada manda la suma de aceptadas.
--   3. Anular o deshacer una aceptación vuelve a calcularlo, y aceptar en otra
--      moneda puede sustituir un importe que solo era lo cotizado.
--   4. `pipeline_summary` añade `closed_value_this_month`.
--
-- Se aplica ANTES de desplegar; la aplicación anterior no usa nada de esto y
-- sigue igual. No cambia negocios existentes. Necesita la 084, la 103 y la
-- 104. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS quoted_value numeric;

COMMENT ON COLUMN public.deals.quoted_value IS
  'Importe que puso la última cotización enviada. Si no coincide con value, el importe lo decidió una persona o una aceptación.';

-- Se llama después de enviar, anular o des-aceptar `p_quote`. No toca un
-- negocio cerrado, con cotizaciones aceptadas o con un importe escrito a mano.
CREATE OR REPLACE FUNCTION public.sync_quoted_deal(p_account uuid, p_quote uuid) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_deal public.deals%ROWTYPE;
  v_total numeric;
  v_currency text;
BEGIN
  SELECT d.* INTO v_deal FROM public.deals d
    WHERE d.account_id = p_account
      AND d.id = (SELECT q.deal_id FROM public.quotes q WHERE q.id = p_quote AND q.account_id = p_account)
    FOR UPDATE;
  IF NOT FOUND OR coalesce(v_deal.status, 'open') IN ('won', 'lost') THEN RETURN; END IF;
  IF coalesce(v_deal.value, 0) <> 0 AND v_deal.value IS DISTINCT FROM v_deal.quoted_value THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.quotes q
             WHERE q.account_id = p_account AND q.deal_id = v_deal.id AND q.status = 'accepted') THEN
    RETURN;
  END IF;

  SELECT q.total, q.currency INTO v_total, v_currency FROM public.quotes q
    WHERE q.account_id = p_account AND q.deal_id = v_deal.id AND q.status = 'sent'
      AND q.total <= 9999999999.99
    ORDER BY coalesce(q.last_sent_at, q.sent_at) DESC NULLS LAST, q.id DESC LIMIT 1;

  UPDATE public.deals d SET
    value = coalesce(v_total, 0), quoted_value = v_total,
    currency = coalesce(v_currency, d.currency), updated_at = now()
  WHERE d.id = v_deal.id AND d.account_id = p_account
    AND (d.value, d.quoted_value, d.currency)
      IS DISTINCT FROM (coalesce(v_total, 0), v_total, coalesce(v_currency, d.currency));
END;
$$;

-- Igual que en la 104, salvo que un importe que solo era lo cotizado no cuenta
-- como «otra moneda».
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
  ELSIF public.currency_code(v_deal.currency) <> v.currency AND v_deal.value <> 0
    AND (v_deal.value IS DISTINCT FROM v_deal.quoted_value OR EXISTS (
      SELECT 1 FROM public.quotes q3
      WHERE q3.account_id = p_account AND q3.deal_id = v_deal.id AND q3.status = 'accepted')) THEN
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

-- Igual que en la 104, salvo la llamada a `sync_quoted_deal`.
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
      PERFORM public.sync_quoted_deal(p_account, p_quote);
    END IF;
  END IF;
END;
$$;

-- Igual que en la 103, salvo la llamada a `sync_quoted_deal`.
CREATE OR REPLACE FUNCTION public.void_quote(
  p_account uuid, p_quote uuid, p_user uuid, p_reason text
) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v public.quotes%ROWTYPE;
BEGIN
  SELECT * INTO v FROM public.quotes WHERE id = p_quote AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'quote_not_found'; END IF;
  IF v.status = 'voided' THEN RETURN; END IF;
  IF v.status = 'accepted' THEN RAISE EXCEPTION 'quote_accepted'; END IF;
  IF v.number IS NULL THEN RAISE EXCEPTION 'quote_not_numbered'; END IF;
  UPDATE public.quotes SET status = 'voided', voided_at = now(), voided_by = p_user,
    void_reason = nullif(left(btrim(coalesce(p_reason, '')), 200), ''),
    revision = revision + 1, updated_at = now()
  WHERE id = p_quote;
  PERFORM public.sync_quoted_deal(p_account, p_quote);
END;
$$;

-- Igual que en la 084, más `closed_value_this_month`: el importe de los
-- negocios que cuenta `closed_this_month`.
CREATE OR REPLACE FUNCTION public.pipeline_summary(p_pipeline_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT account_id, date_trunc('month', today) AT TIME ZONE time_zone AS month_start
    FROM public.report_scope()
  )
  SELECT coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb) FROM (
    SELECT d.stage_id, d.assigned_to, coalesce(d.status, 'open') AS status,
      public.currency_code(d.currency) AS currency,
      count(*) AS deals, sum(d.value) AS value,
      count(*) FILTER (WHERE d.status IN ('won', 'lost')
        AND coalesce(d.closed_at, d.updated_at, d.created_at) >= me.month_start) AS closed_this_month,
      coalesce(sum(d.value) FILTER (WHERE d.status IN ('won', 'lost')
        AND coalesce(d.closed_at, d.updated_at, d.created_at) >= me.month_start), 0) AS closed_value_this_month
    FROM me JOIN public.deals d ON d.account_id = me.account_id AND d.pipeline_id = p_pipeline_id
    GROUP BY 1, 2, 3, 4
  ) g;
$$;

REVOKE ALL ON FUNCTION public.sync_quoted_deal(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_quoted_deal(uuid, uuid) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('108', 'supabase/migrations/108_quoted_deal_value.sql')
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
  ('108', 'docs/deploy/quoted-deal-value.sql')
ON CONFLICT (version) DO NOTHING;
