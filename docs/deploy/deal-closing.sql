-- ============================================================
-- CRM — cierre de negocios
-- Migration 094.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/deal-closing.sql 094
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
-- ##  094_deal_closing.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 094_deal_closing
--
-- Cerrar un negocio pasa a ser una operación del servidor:
--
--   1. `pipeline_stages.role`: qué etapa hace de Cotizando, de Ganados y de
--      Perdidos en cada embudo. Una por embudo.
--   2. `deals`: motivo de pérdida, nota de productos, quién cerró y si era
--      un cliente nuevo.
--   3. `deal_loss_reasons`: motivos de pérdida de cada empresa.
--   4. `deal_transitions`: cada cierre, reapertura y entrada en Cotizando,
--      con lo necesario para repetir una petición sin duplicarla y para
--      deshacerla.
--   5. Funciones del servidor: pasar a Cotizando, cerrar, deshacer, reabrir.
--   6. Lecturas: estado del negocio de cada contacto y motivos por embudo.
--   7. `deals` entra en Realtime.
--
-- Se aplica ANTES de desplegar. Solo añade: la aplicación anterior no usa
-- nada de esto y sigue igual. Necesita la 084. Idempotente. Ejecutar en una
-- transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Papel de cada etapa
-- ------------------------------------------------------------

ALTER TABLE public.pipeline_stages ADD COLUMN IF NOT EXISTS role text;

COMMENT ON COLUMN public.pipeline_stages.role IS
  'quoting: Cotizando. won: Ganados. lost: Perdidos. NULL: etapa normal. Una de cada por embudo.';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
      WHERE conname = 'pipeline_stages_role_check' AND conrelid = 'public.pipeline_stages'::regclass) THEN
    ALTER TABLE public.pipeline_stages
      ADD CONSTRAINT pipeline_stages_role_check CHECK (role IN ('quoting', 'won', 'lost'));
  END IF;
  -- Diferida: dos etapas pueden intercambiar su papel en un mismo guardado.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
      WHERE conname = 'pipeline_stages_one_per_role' AND conrelid = 'public.pipeline_stages'::regclass) THEN
    ALTER TABLE public.pipeline_stages
      ADD CONSTRAINT pipeline_stages_one_per_role UNIQUE (pipeline_id, role) DEFERRABLE INITIALLY DEFERRED;
  END IF;
END;
$$;

-- Relleno inicial, solo la primera vez: repetir la migración no pisa lo que
-- cada empresa haya elegido después.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.schema_release WHERE version = '094') THEN RETURN; END IF;

  -- Ganados: la última etapa por posición, si el embudo tiene dos o más.
  UPDATE public.pipeline_stages s SET role = 'won'
  FROM (
    SELECT DISTINCT ON (pipeline_id) id, pipeline_id
    FROM public.pipeline_stages
    ORDER BY pipeline_id, position DESC, created_at DESC NULLS LAST, id DESC
  ) last
  WHERE s.id = last.id AND s.role IS NULL
    AND (SELECT count(*) FROM public.pipeline_stages c WHERE c.pipeline_id = last.pipeline_id) >= 2;

  -- Perdidos: la primera etapa cuyo nombre lo dice. Si ninguna, no hay.
  UPDATE public.pipeline_stages s SET role = 'lost'
  FROM (
    SELECT DISTINCT ON (pipeline_id) id
    FROM public.pipeline_stages
    WHERE role IS NULL AND (name ILIKE '%perdid%' OR name ILIKE '%lost%' OR name ILIKE '%실패%')
    ORDER BY pipeline_id, position, id
  ) pick
  WHERE s.id = pick.id;

  -- Cotizando: la primera etapa cuyo nombre lo dice.
  UPDATE public.pipeline_stages s SET role = 'quoting'
  FROM (
    SELECT DISTINCT ON (pipeline_id) id
    FROM public.pipeline_stages
    WHERE role IS NULL AND (name ILIKE '%cotiz%' OR name ILIKE '%presupuest%' OR name ILIKE '%propuesta%'
      OR name ILIKE '%quot%' OR name ILIKE '%proposal%' OR name ILIKE '%견적%' OR name ILIKE '%제안%')
    ORDER BY pipeline_id, position, id
  ) pick
  WHERE s.id = pick.id;

  -- Si ningún nombre lo dice: la segunda etapa de un embudo de tres o más.
  UPDATE public.pipeline_stages s SET role = 'quoting'
  FROM (
    SELECT id, pipeline_id,
      row_number() OVER (PARTITION BY pipeline_id ORDER BY position, created_at NULLS LAST, id) AS n,
      count(*) OVER (PARTITION BY pipeline_id) AS total
    FROM public.pipeline_stages
  ) ranked
  WHERE s.id = ranked.id AND ranked.n = 2 AND ranked.total >= 3 AND s.role IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.pipeline_stages q
      WHERE q.pipeline_id = ranked.pipeline_id AND q.role = 'quoting');
END;
$$;

-- ------------------------------------------------------------
-- 2. Datos del cierre en el negocio
-- ------------------------------------------------------------

-- Sin clave foránea: estos campos los escribe solo el servidor, que comprueba
-- a qué empresa pertenecen. El autor consta aunque su cuenta se borre.
ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS lost_reason_id uuid,
  ADD COLUMN IF NOT EXISTS lost_reason_note text,
  ADD COLUMN IF NOT EXISTS products_note text,
  ADD COLUMN IF NOT EXISTS closed_by uuid,
  ADD COLUMN IF NOT EXISTS is_new_customer boolean;

COMMENT ON COLUMN public.deals.lost_reason_id IS 'Motivo de `deal_loss_reasons` al perderlo. NULL: sin motivo.';
COMMENT ON COLUMN public.deals.lost_reason_note IS 'Detalle escrito del motivo, si el motivo lo admite.';
COMMENT ON COLUMN public.deals.products_note IS 'Qué se vendió, en texto libre. Se escribe al ganar.';
COMMENT ON COLUMN public.deals.closed_by IS 'Usuario que lo cerró. NULL si está abierto o lo cerró un proceso.';
COMMENT ON COLUMN public.deals.is_new_customer IS
  'Al ganarlo: el contacto no tenía otro negocio ganado. NULL si no está ganado o no tiene contacto.';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
      WHERE conname = 'deals_lost_reason_note_length' AND conrelid = 'public.deals'::regclass) THEN
    ALTER TABLE public.deals
      ADD CONSTRAINT deals_lost_reason_note_length CHECK (char_length(lost_reason_note) <= 300);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
      WHERE conname = 'deals_products_note_length' AND conrelid = 'public.deals'::regclass) THEN
    ALTER TABLE public.deals
      ADD CONSTRAINT deals_products_note_length CHECK (char_length(products_note) <= 500);
  END IF;
END;
$$;

-- Al borrar un contacto, el texto libre del cierre se va con él, como las
-- notas del negocio. La marca deja pasar el cambio por la protección de la
-- migración siguiente.
CREATE OR REPLACE FUNCTION public.clear_deal_closing_text() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM set_config('wacrm.deal_guard', 'off', true);
  UPDATE public.deals SET products_note = NULL, lost_reason_note = NULL
    WHERE contact_id = OLD.id AND (products_note IS NOT NULL OR lost_reason_note IS NOT NULL);
  PERFORM set_config('wacrm.deal_guard', '', true);
  RETURN OLD;
END;
$$;
CREATE OR REPLACE TRIGGER clear_deal_closing_text BEFORE DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.clear_deal_closing_text();

-- ------------------------------------------------------------
-- 3. Motivos de pérdida
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.deal_loss_reasons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 60),
  -- Al elegirlo se ofrece escribir un detalle («Otro»).
  allows_note boolean NOT NULL DEFAULT false,
  position integer NOT NULL DEFAULT 0,
  -- No se borran: un motivo archivado deja de ofrecerse y sigue en los informes.
  archived_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.deal_loss_reasons IS
  'Motivos de pérdida de cada empresa (094). Solo los lee y escribe el servidor.';

CREATE UNIQUE INDEX IF NOT EXISTS deal_loss_reasons_label
  ON public.deal_loss_reasons (account_id, lower(btrim(label))) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS deal_loss_reasons_order
  ON public.deal_loss_reasons (account_id, position, id);

ALTER TABLE public.deal_loss_reasons ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.deal_loss_reasons FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.deal_loss_reasons TO service_role;

-- Lista inicial, una sola vez por empresa. `p_with_note` es la etiqueta que
-- admite detalle.
CREATE OR REPLACE FUNCTION public.seed_deal_loss_reasons(p_account uuid, p_labels text[], p_with_note text)
RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('deal_loss_reasons:' || p_account::text, 0));
  IF EXISTS (SELECT 1 FROM public.deal_loss_reasons WHERE account_id = p_account) THEN RETURN; END IF;
  INSERT INTO public.deal_loss_reasons (account_id, label, allows_note, position)
  SELECT p_account, btrim(l.label), l.label = p_with_note, l.n::integer - 1
  FROM unnest(p_labels) WITH ORDINALITY AS l(label, n);
END;
$$;

-- ------------------------------------------------------------
-- 4. El libro de cierres
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.deal_transitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  -- Sobrevive al negocio: la petición sigue constando aunque se deshaga o se borre.
  deal_id uuid REFERENCES public.deals(id) ON DELETE SET NULL,
  request_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('quoting', 'won', 'lost', 'reopen')),
  source text NOT NULL DEFAULT 'chat' CHECK (source IN ('chat', 'board', 'form', 'automation', 'stage')),
  actor_user_id uuid,
  -- El negocio no existía: lo creó esta misma operación.
  created_deal boolean NOT NULL DEFAULT false,
  -- Cómo estaba el negocio antes, para deshacer.
  previous jsonb NOT NULL DEFAULT '{}'::jsonb,
  value numeric(12,2),
  currency text,
  is_new_customer boolean,
  -- Hasta cuándo se acepta deshacer. NULL: no se puede.
  undo_until timestamptz,
  undone_at timestamptz,
  undone_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT deal_transitions_request UNIQUE (account_id, request_id)
);
COMMENT ON TABLE public.deal_transitions IS
  'Cierres, reaperturas y entradas en Cotizando de los negocios (094). Una fila por petición.';

-- Entrar en Cotizando cuenta una vez por negocio.
CREATE UNIQUE INDEX IF NOT EXISTS deal_transitions_first_quoting
  ON public.deal_transitions (deal_id) WHERE action = 'quoting';
CREATE INDEX IF NOT EXISTS deal_transitions_deal
  ON public.deal_transitions (deal_id, created_at DESC);

ALTER TABLE public.deal_transitions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.deal_transitions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.deal_transitions TO service_role;

-- ------------------------------------------------------------
-- 5. Quién actúa cuando escribe el servidor
-- ------------------------------------------------------------

-- Igual que la 077, salvo que el autor puede venir declarado por la función
-- del servidor que hace el cambio: quien se asigna un negocio a sí mismo no
-- recibe aviso.
CREATE OR REPLACE FUNCTION public.notify_deal_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_assignee_user_id UUID;
  v_contact_name TEXT;
  v_actor_name TEXT;
  v_actor UUID := COALESCE(auth.uid(), NULLIF(current_setting('wacrm.deal_actor', true), '')::uuid);
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_to IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.assigned_to IS NULL
       OR NEW.assigned_to IS NOT DISTINCT FROM OLD.assigned_to THEN
      RETURN NEW;
    END IF;
  END IF;

  SELECT user_id INTO v_assignee_user_id FROM profiles WHERE id = NEW.assigned_to;
  -- assigned_to sin perfil que se pueda resolver (clave antigua o datos de
  -- otra empresa): no hay a quién avisar.
  IF v_assignee_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF v_actor IS NOT NULL AND v_actor = v_assignee_user_id THEN
    RETURN NEW;
  END IF;

  IF NEW.contact_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
    FROM contacts WHERE id = NEW.contact_id;
  END IF;

  IF v_actor IS NOT NULL THEN
    SELECT full_name INTO v_actor_name
    FROM profiles WHERE user_id = v_actor;
  END IF;

  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, title, body, data
  ) VALUES (
    NEW.account_id,
    v_assignee_user_id,
    'deal_assigned',
    NEW.conversation_id,
    NEW.contact_id,
    v_actor,
    'Negocio asignado',
    COALESCE(v_actor_name, 'Alguien') || ' te asignó un negocio: ' ||
      COALESCE(NULLIF(NEW.title, ''), 'Negocio sin título') ||
      CASE WHEN v_contact_name IS NOT NULL THEN ' (' || v_contact_name || ')' ELSE '' END,
    jsonb_strip_nulls(jsonb_build_object(
      'actor_name', v_actor_name,
      'contact_name', v_contact_name,
      'deal_title', NULLIF(NEW.title, '')
    ))
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to create deal-assignment notification for deal %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.notify_deal_assigned() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.notify_deal_assigned() FROM PUBLIC, anon, authenticated;

-- Un negocio abierto que entra en la etapa de Cotizando queda anotado, venga
-- de donde venga. Un fallo aquí no impide mover el negocio.
CREATE OR REPLACE FUNCTION public.record_deal_quoting() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF coalesce(NEW.status, 'open') = 'open'
    AND (TG_OP = 'INSERT' OR NEW.stage_id IS DISTINCT FROM OLD.stage_id)
    AND EXISTS (SELECT 1 FROM public.pipeline_stages s WHERE s.id = NEW.stage_id AND s.role = 'quoting')
  THEN
    INSERT INTO public.deal_transitions (account_id, deal_id, request_id, action, source, actor_user_id, created_deal)
    VALUES (NEW.account_id, NEW.id, gen_random_uuid(), 'quoting', 'stage',
      coalesce(auth.uid(), nullif(current_setting('wacrm.deal_actor', true), '')::uuid), TG_OP = 'INSERT')
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No se anotó la entrada en Cotizando del negocio %: %', NEW.id, SQLERRM;
  RETURN NULL;
END;
$$;
CREATE OR REPLACE TRIGGER record_deal_quoting AFTER INSERT OR UPDATE OF stage_id ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.record_deal_quoting();

-- ------------------------------------------------------------
-- 6. Piezas de las operaciones
-- ------------------------------------------------------------

-- La etapa de un embudo con ese papel. NULL si no la tiene.
CREATE OR REPLACE FUNCTION public.pipeline_role_stage(p_pipeline uuid, p_role text) RETURNS uuid
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT s.id FROM public.pipeline_stages s WHERE s.pipeline_id = p_pipeline AND s.role = p_role LIMIT 1;
$$;

-- La primera etapa en la que un negocio puede estar abierto.
CREATE OR REPLACE FUNCTION public.pipeline_first_open_stage(p_pipeline uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT s.id FROM public.pipeline_stages s
  WHERE s.pipeline_id = p_pipeline AND s.role IS DISTINCT FROM 'won' AND s.role IS DISTINCT FROM 'lost'
  ORDER BY s.position, s.created_at NULLS LAST, s.id LIMIT 1;
$$;

-- El embudo donde el chat crea negocios: el más antiguo de la empresa.
CREATE OR REPLACE FUNCTION public.account_chat_pipeline(p_account uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p.id FROM public.pipelines p WHERE p.account_id = p_account
  ORDER BY p.created_at NULLS LAST, p.id LIMIT 1;
$$;

-- «Nombre del contacto · fecha de hoy en la zona de la empresa».
CREATE OR REPLACE FUNCTION public.deal_auto_title(p_account uuid, p_contact uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT left(coalesce(nullif(btrim(k.name), ''), nullif(btrim(k.phone), ''), 'WhatsApp'), 80)
    || ' · ' || to_char(now() AT TIME ZONE a.timezone, 'YYYY-MM-DD')
  FROM public.contacts k JOIN public.accounts a ON a.id = k.account_id
  WHERE k.id = p_contact AND k.account_id = p_account;
$$;

-- Lo que hace falta para devolver un negocio a como estaba.
CREATE OR REPLACE FUNCTION public.deal_snapshot(p_deal uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'status', coalesce(d.status, 'open'), 'stage_id', d.stage_id, 'value', d.value, 'currency', d.currency,
    'closed_at', d.closed_at, 'assigned_to', d.assigned_to, 'lost_reason_id', d.lost_reason_id,
    'lost_reason_note', d.lost_reason_note, 'products_note', d.products_note, 'closed_by', d.closed_by,
    'is_new_customer', d.is_new_customer)
  FROM public.deals d WHERE d.id = p_deal;
$$;

-- La respuesta de cerrar, deshacer y reabrir. `deal` es nulo si ya no existe.
CREATE OR REPLACE FUNCTION public.deal_result(p_transition uuid, p_replayed boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'ok', true, 'replayed', p_replayed, 'transition_id', t.id, 'action', t.action, 'created', t.created_deal,
    'undo_until', t.undo_until, 'undone', t.undone_at IS NOT NULL, 'is_new_customer', t.is_new_customer,
    'previous_status', t.previous ->> 'status',
    'deal', (SELECT to_jsonb(d) FROM public.deals d WHERE d.id = t.deal_id))
  FROM public.deal_transitions t WHERE t.id = p_transition;
$$;

-- ------------------------------------------------------------
-- 7. Pasar a Cotizando
-- ------------------------------------------------------------

-- Mueve a Cotizando el negocio abierto más reciente del contacto, o crea uno
-- con monto 0. `p_expected_deal` es el negocio abierto que vio quien pulsa
-- (NULL: no veía ninguno); si ya no coincide, no se toca nada.
CREATE OR REPLACE FUNCTION public.deal_set_quoting(
  p_account uuid, p_actor uuid, p_contact uuid,
  p_expected_deal uuid DEFAULT NULL, p_conversation uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_deal public.deals;
  v_pipeline uuid;
  v_stage uuid;
  v_profile uuid;
  v_conversation uuid;
  v_created boolean := false;
  v_changed boolean := false;
BEGIN
  IF p_account IS NULL OR p_contact IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_request');
  END IF;
  PERFORM set_config('wacrm.deal_actor', coalesce(p_actor::text, ''), true);

  -- Una operación a la vez por contacto.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('deal:' || p_contact::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.contacts k WHERE k.id = p_contact AND k.account_id = p_account) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'contact_not_found');
  END IF;

  SELECT * INTO v_deal FROM public.deals d
    WHERE d.account_id = p_account AND d.contact_id = p_contact AND coalesce(d.status, 'open') = 'open'
    ORDER BY d.updated_at DESC NULLS LAST, d.id DESC LIMIT 1 FOR UPDATE;
  IF v_deal.id IS DISTINCT FROM p_expected_deal THEN
    RETURN jsonb_build_object('ok', false, 'error', 'deal_changed');
  END IF;

  v_pipeline := coalesce(v_deal.pipeline_id, public.account_chat_pipeline(p_account));
  IF v_pipeline IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_pipeline'); END IF;
  v_stage := public.pipeline_role_stage(v_pipeline, 'quoting');
  IF v_stage IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'quoting_stage_missing'); END IF;

  IF p_conversation IS NOT NULL THEN
    SELECT c.id INTO v_conversation FROM public.conversations c
      WHERE c.id = p_conversation AND c.account_id = p_account AND c.contact_id = p_contact;
  END IF;

  IF v_deal.id IS NULL THEN
    SELECT p.id INTO v_profile FROM public.profiles p WHERE p.user_id = p_actor AND p.account_id = p_account;
    INSERT INTO public.deals (account_id, user_id, pipeline_id, stage_id, contact_id, conversation_id, title,
      value, currency, status, assigned_to)
    VALUES (p_account, p_actor, v_pipeline, v_stage, p_contact, v_conversation,
      public.deal_auto_title(p_account, p_contact), 0,
      (SELECT coalesce(nullif(btrim(a.default_currency), ''), 'USD') FROM public.accounts a WHERE a.id = p_account),
      'open', v_profile)
    RETURNING * INTO v_deal;
    v_created := true;
    v_changed := true;
  ELSIF v_deal.stage_id IS DISTINCT FROM v_stage THEN
    UPDATE public.deals SET stage_id = v_stage, conversation_id = coalesce(conversation_id, v_conversation)
      WHERE id = v_deal.id
      RETURNING * INTO v_deal;
    v_changed := true;
  END IF;

  RETURN jsonb_build_object('ok', true, 'created', v_created, 'changed', v_changed, 'deal', to_jsonb(v_deal));
END;
$$;

-- ------------------------------------------------------------
-- 8. Cerrar como ganado o como perdido
-- ------------------------------------------------------------

-- Se indica el contacto (cierra su negocio abierto más reciente, o crea uno ya
-- cerrado si no tiene) o el negocio, nunca los dos. Repetir `p_request`
-- devuelve lo que se hizo la primera vez.
CREATE OR REPLACE FUNCTION public.deal_close(
  p_account uuid, p_actor uuid, p_request uuid, p_action text,
  p_contact uuid DEFAULT NULL, p_deal uuid DEFAULT NULL, p_expected_deal uuid DEFAULT NULL,
  p_conversation uuid DEFAULT NULL, p_value numeric DEFAULT NULL, p_products text DEFAULT NULL,
  p_reason uuid DEFAULT NULL, p_note text DEFAULT NULL, p_source text DEFAULT 'chat',
  p_allow_recent boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_deal public.deals;
  v_recent public.deals;
  v_reason public.deal_loss_reasons;
  v_transition uuid;
  v_previous jsonb := '{}'::jsonb;
  v_created boolean := false;
  v_contact uuid;
  v_pipeline uuid;
  v_stage uuid;
  v_profile uuid;
  v_conversation uuid;
  v_new boolean;
  v_note text;
  v_products text := nullif(left(btrim(coalesce(p_products, '')), 500), '');
BEGIN
  IF p_account IS NULL OR p_request IS NULL OR p_action IS NULL OR p_action NOT IN ('won', 'lost')
    OR (p_contact IS NULL) = (p_deal IS NULL)
    OR p_source IS NULL OR p_source NOT IN ('chat', 'board', 'form', 'automation')
  THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_request');
  END IF;
  IF p_action = 'won' AND (p_value IS NULL OR p_value <= 0 OR p_value > 9999999999.99 OR p_value <> round(p_value, 2)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_value');
  END IF;
  PERFORM set_config('wacrm.deal_actor', coalesce(p_actor::text, ''), true);

  -- 1. Un cierre a la vez por negocio o por contacto.
  IF p_deal IS NOT NULL THEN
    SELECT * INTO v_deal FROM public.deals d WHERE d.id = p_deal AND d.account_id = p_account FOR UPDATE;
  ELSE
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('deal:' || p_contact::text, 0));
  END IF;

  -- 2. La misma petición devuelve lo que ya se hizo, aunque el negocio ya no exista.
  SELECT t.id INTO v_transition FROM public.deal_transitions t
    WHERE t.account_id = p_account AND t.request_id = p_request;
  IF v_transition IS NOT NULL THEN RETURN public.deal_result(v_transition, true); END IF;

  -- 3. El negocio que se cierra.
  IF p_deal IS NOT NULL THEN
    IF v_deal.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'deal_not_found'); END IF;
    IF coalesce(v_deal.status, 'open') <> 'open' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'deal_changed');
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.contacts k WHERE k.id = p_contact AND k.account_id = p_account) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'contact_not_found');
    END IF;
    SELECT * INTO v_deal FROM public.deals d
      WHERE d.account_id = p_account AND d.contact_id = p_contact AND coalesce(d.status, 'open') = 'open'
      ORDER BY d.updated_at DESC NULLS LAST, d.id DESC LIMIT 1 FOR UPDATE;
    IF v_deal.id IS DISTINCT FROM p_expected_deal THEN
      RETURN jsonb_build_object('ok', false, 'error', 'deal_changed');
    END IF;
  END IF;
  v_contact := coalesce(p_contact, v_deal.contact_id);

  -- 4. El motivo, solo al perder.
  IF p_action = 'lost' AND p_reason IS NOT NULL THEN
    SELECT * INTO v_reason FROM public.deal_loss_reasons r
      WHERE r.id = p_reason AND r.account_id = p_account AND r.archived_at IS NULL;
    IF v_reason.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'reason_not_found'); END IF;
    IF v_reason.allows_note THEN v_note := nullif(left(btrim(coalesce(p_note, '')), 300), ''); END IF;
  END IF;

  SELECT p.id INTO v_profile FROM public.profiles p WHERE p.user_id = p_actor AND p.account_id = p_account;
  IF p_conversation IS NOT NULL AND v_contact IS NOT NULL THEN
    SELECT c.id INTO v_conversation FROM public.conversations c
      WHERE c.id = p_conversation AND c.account_id = p_account AND c.contact_id = v_contact;
  END IF;

  -- 5. Dónde queda.
  IF v_deal.id IS NULL THEN
    -- Sin negocio abierto: se crea ya cerrado. Una venta del mismo contacto
    -- hace un momento casi siempre es la misma, confirmada dos veces.
    IF p_action = 'won' AND NOT coalesce(p_allow_recent, false) THEN
      SELECT * INTO v_recent FROM public.deals d
        WHERE d.account_id = p_account AND d.contact_id = v_contact AND d.status = 'won'
          AND d.closed_at > now() - interval '2 minutes'
        ORDER BY d.closed_at DESC LIMIT 1;
      IF v_recent.id IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', 'recent_sale', 'deal_id', v_recent.id,
          'value', v_recent.value, 'currency', v_recent.currency, 'closed_at', v_recent.closed_at);
      END IF;
    END IF;
    v_pipeline := public.account_chat_pipeline(p_account);
    IF v_pipeline IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_pipeline'); END IF;
    -- Sin etapa con ese papel: la última para una venta, la primera para una pérdida.
    v_stage := coalesce(public.pipeline_role_stage(v_pipeline, p_action), (
      SELECT s.id FROM public.pipeline_stages s WHERE s.pipeline_id = v_pipeline
      ORDER BY CASE WHEN p_action = 'won' THEN -s.position ELSE s.position END, s.id LIMIT 1));
    IF v_stage IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_stage'); END IF;
    v_created := true;
  ELSE
    v_previous := public.deal_snapshot(v_deal.id);
    v_stage := coalesce(public.pipeline_role_stage(v_deal.pipeline_id, p_action), v_deal.stage_id);
  END IF;

  -- 6. Cliente nuevo: el contacto no tiene otro negocio ganado.
  IF p_action = 'won' AND v_contact IS NOT NULL THEN
    v_new := NOT EXISTS (SELECT 1 FROM public.deals o
      WHERE o.account_id = p_account AND o.contact_id = v_contact AND o.status = 'won'
        AND o.id IS DISTINCT FROM v_deal.id);
  END IF;

  -- 7. El negocio.
  IF v_created THEN
    INSERT INTO public.deals (account_id, user_id, pipeline_id, stage_id, contact_id, conversation_id, title,
      value, currency, status, closed_at, assigned_to, products_note, lost_reason_id, lost_reason_note,
      closed_by, is_new_customer)
    VALUES (p_account, p_actor, v_pipeline, v_stage, v_contact, v_conversation,
      public.deal_auto_title(p_account, v_contact),
      CASE WHEN p_action = 'won' THEN p_value ELSE 0 END,
      (SELECT coalesce(nullif(btrim(a.default_currency), ''), 'USD') FROM public.accounts a WHERE a.id = p_account),
      p_action, now(), v_profile,
      CASE WHEN p_action = 'won' THEN v_products END,
      CASE WHEN p_action = 'lost' THEN p_reason END, v_note, p_actor, v_new)
    RETURNING * INTO v_deal;
  ELSE
    UPDATE public.deals SET
      status = p_action,
      closed_at = now(),
      stage_id = v_stage,
      value = CASE WHEN p_action = 'won' THEN p_value ELSE value END,
      products_note = CASE WHEN p_action = 'won' THEN v_products ELSE products_note END,
      lost_reason_id = CASE WHEN p_action = 'lost' THEN p_reason END,
      lost_reason_note = v_note,
      closed_by = p_actor,
      is_new_customer = v_new,
      assigned_to = coalesce(assigned_to, v_profile),
      conversation_id = coalesce(conversation_id, v_conversation)
    WHERE id = v_deal.id
    RETURNING * INTO v_deal;
  END IF;

  -- 8. El libro. Se puede deshacer durante 15 segundos.
  INSERT INTO public.deal_transitions (account_id, deal_id, request_id, action, source, actor_user_id,
    created_deal, previous, value, currency, is_new_customer, undo_until)
  VALUES (p_account, v_deal.id, p_request, p_action, p_source, p_actor, v_created, v_previous,
    v_deal.value, public.currency_code(v_deal.currency), v_new, now() + interval '15 seconds')
  RETURNING id INTO v_transition;

  RETURN public.deal_result(v_transition, false);
END;
$$;

-- ------------------------------------------------------------
-- 9. Deshacer un cierre
-- ------------------------------------------------------------

-- Devuelve el negocio a como estaba. Si lo creó ese mismo cierre, lo borra.
-- Repetirlo no hace nada más.
CREATE OR REPLACE FUNCTION public.deal_undo(p_account uuid, p_actor uuid, p_transition uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_t public.deal_transitions;
  v_deal public.deals;
  v_stage uuid;
BEGIN
  IF p_account IS NULL OR p_transition IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_request');
  END IF;
  PERFORM set_config('wacrm.deal_actor', coalesce(p_actor::text, ''), true);

  SELECT * INTO v_t FROM public.deal_transitions t
    WHERE t.id = p_transition AND t.account_id = p_account FOR UPDATE;
  IF v_t.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'transition_not_found'); END IF;
  IF v_t.undone_at IS NOT NULL THEN RETURN public.deal_result(v_t.id, true); END IF;
  IF v_t.action NOT IN ('won', 'lost') OR v_t.undo_until IS NULL OR now() > v_t.undo_until THEN
    RETURN jsonb_build_object('ok', false, 'error', 'undo_expired');
  END IF;

  SELECT * INTO v_deal FROM public.deals d WHERE d.id = v_t.deal_id AND d.account_id = p_account FOR UPDATE;
  -- Otra persona lo tocó después: no se pisa.
  IF v_deal.id IS NULL OR v_deal.status IS DISTINCT FROM v_t.action OR EXISTS (
    SELECT 1 FROM public.deal_transitions x
    WHERE x.deal_id = v_t.deal_id AND x.id <> v_t.id AND x.action <> 'quoting' AND x.created_at >= v_t.created_at
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'state_changed');
  END IF;

  UPDATE public.deal_transitions SET undone_at = now(), undone_by = p_actor WHERE id = v_t.id;

  IF v_t.created_deal THEN
    DELETE FROM public.deals WHERE id = v_deal.id;
  ELSE
    -- La etapa anterior, si sigue existiendo en ese embudo.
    SELECT s.id INTO v_stage FROM public.pipeline_stages s
      WHERE s.id = (v_t.previous ->> 'stage_id')::uuid AND s.pipeline_id = v_deal.pipeline_id;
    UPDATE public.deals SET
      status = coalesce(v_t.previous ->> 'status', 'open'),
      closed_at = (v_t.previous ->> 'closed_at')::timestamptz,
      stage_id = coalesce(v_stage, public.pipeline_first_open_stage(v_deal.pipeline_id), stage_id),
      value = coalesce((v_t.previous ->> 'value')::numeric, value),
      currency = coalesce(v_t.previous ->> 'currency', currency),
      assigned_to = (SELECT p.id FROM public.profiles p
        WHERE p.id = (v_t.previous ->> 'assigned_to')::uuid AND p.account_id = p_account),
      lost_reason_id = (v_t.previous ->> 'lost_reason_id')::uuid,
      lost_reason_note = v_t.previous ->> 'lost_reason_note',
      products_note = v_t.previous ->> 'products_note',
      closed_by = (v_t.previous ->> 'closed_by')::uuid,
      is_new_customer = (v_t.previous ->> 'is_new_customer')::boolean
    WHERE id = v_deal.id;
  END IF;

  RETURN public.deal_result(v_t.id, false);
END;
$$;

-- ------------------------------------------------------------
-- 10. Reabrir un negocio cerrado
-- ------------------------------------------------------------

-- Sin `p_stage` vuelve a la etapa que tenía antes de cerrarse; si ya no
-- sirve, a la primera en la que puede estar abierto.
CREATE OR REPLACE FUNCTION public.deal_reopen(
  p_account uuid, p_actor uuid, p_request uuid, p_deal uuid,
  p_stage uuid DEFAULT NULL, p_source text DEFAULT 'board'
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_deal public.deals;
  v_transition uuid;
  v_stage uuid;
  v_before uuid;
BEGIN
  IF p_account IS NULL OR p_request IS NULL OR p_deal IS NULL
    OR p_source IS NULL OR p_source NOT IN ('chat', 'board', 'form', 'automation')
  THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_request');
  END IF;
  PERFORM set_config('wacrm.deal_actor', coalesce(p_actor::text, ''), true);

  SELECT * INTO v_deal FROM public.deals d WHERE d.id = p_deal AND d.account_id = p_account FOR UPDATE;
  SELECT t.id INTO v_transition FROM public.deal_transitions t
    WHERE t.account_id = p_account AND t.request_id = p_request;
  IF v_transition IS NOT NULL THEN RETURN public.deal_result(v_transition, true); END IF;
  IF v_deal.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'deal_not_found'); END IF;
  IF coalesce(v_deal.status, 'open') = 'open' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'deal_changed');
  END IF;

  IF p_stage IS NOT NULL THEN
    SELECT s.id INTO v_stage FROM public.pipeline_stages s
      WHERE s.id = p_stage AND s.pipeline_id = v_deal.pipeline_id
        AND s.role IS DISTINCT FROM 'won' AND s.role IS DISTINCT FROM 'lost';
    IF v_stage IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'stage_invalid'); END IF;
  ELSE
    SELECT (x.previous ->> 'stage_id')::uuid INTO v_before FROM public.deal_transitions x
      WHERE x.deal_id = v_deal.id AND x.action IN ('won', 'lost') AND x.undone_at IS NULL
      ORDER BY x.created_at DESC LIMIT 1;
    SELECT s.id INTO v_stage FROM public.pipeline_stages s
      WHERE s.id = v_before AND s.pipeline_id = v_deal.pipeline_id
        AND s.role IS DISTINCT FROM 'won' AND s.role IS DISTINCT FROM 'lost';
    v_stage := coalesce(v_stage, public.pipeline_first_open_stage(v_deal.pipeline_id));
    IF v_stage IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_open_stage'); END IF;
  END IF;

  INSERT INTO public.deal_transitions (account_id, deal_id, request_id, action, source, actor_user_id, previous)
  VALUES (p_account, v_deal.id, p_request, 'reopen', p_source, p_actor, public.deal_snapshot(v_deal.id))
  RETURNING id INTO v_transition;

  UPDATE public.deals SET status = 'open', closed_at = NULL, stage_id = v_stage,
      lost_reason_id = NULL, lost_reason_note = NULL, closed_by = NULL, is_new_customer = NULL
    WHERE id = v_deal.id;

  RETURN public.deal_result(v_transition, false);
END;
$$;

-- ------------------------------------------------------------
-- 11. Lecturas para la interfaz
-- ------------------------------------------------------------

-- El negocio que manda de cada contacto: el abierto más reciente; si no hay,
-- el último cerrado. { contacto: { deal_id, stage, state } }, con `state` en
-- open, quoting, won o lost. Cada persona ve lo que sus permisos le dejan.
CREATE OR REPLACE FUNCTION public.contact_deal_states(p_contact_ids uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_object_agg(pick.contact_id, jsonb_build_object(
    'deal_id', pick.id,
    'stage', s.name,
    'state', CASE WHEN pick.status IN ('won', 'lost') THEN pick.status
      WHEN s.role = 'quoting' THEN 'quoting' ELSE 'open' END
  )), '{}'::jsonb)
  FROM (
    SELECT DISTINCT ON (d.contact_id) d.contact_id, d.id, d.stage_id, coalesce(d.status, 'open') AS status
    FROM public.deals d
    WHERE d.account_id = (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid()))
      AND d.contact_id = ANY (p_contact_ids)
    ORDER BY d.contact_id,
      (coalesce(d.status, 'open') = 'open') DESC,
      CASE WHEN coalesce(d.status, 'open') = 'open' THEN d.updated_at
        ELSE coalesce(d.closed_at, d.updated_at) END DESC NULLS LAST,
      d.id DESC
  ) pick JOIN public.pipeline_stages s ON s.id = pick.stage_id;
$$;

-- Negocios perdidos de un embudo por motivo y vendedor. `closed_this_month`,
-- como en `pipeline_summary`: desde el día 1 del mes de la empresa.
CREATE OR REPLACE FUNCTION public.pipeline_loss_reasons(p_pipeline_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT account_id, date_trunc('month', today) AT TIME ZONE time_zone AS month_start
    FROM public.report_scope()
  )
  SELECT coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb) FROM (
    SELECT d.lost_reason_id AS reason_id, d.assigned_to, count(*) AS deals,
      count(*) FILTER (WHERE coalesce(d.closed_at, d.updated_at, d.created_at) >= me.month_start) AS closed_this_month
    FROM me JOIN public.deals d
      ON d.account_id = me.account_id AND d.pipeline_id = p_pipeline_id AND d.status = 'lost'
    GROUP BY 1, 2
  ) g;
$$;

-- ------------------------------------------------------------
-- 12. Realtime: la bandeja se entera de un negocio que cambia
-- ------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime')
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'deals')
  THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.deals;
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 13. Permisos de ejecución
-- ------------------------------------------------------------

DO $$
DECLARE f text;
BEGIN
  -- Solo el servidor.
  FOREACH f IN ARRAY ARRAY[
    'seed_deal_loss_reasons(uuid, text[], text)',
    'pipeline_role_stage(uuid, text)', 'pipeline_first_open_stage(uuid)', 'account_chat_pipeline(uuid)',
    'deal_auto_title(uuid, uuid)', 'deal_snapshot(uuid)', 'deal_result(uuid, boolean)',
    'deal_set_quoting(uuid, uuid, uuid, uuid, uuid)',
    'deal_close(uuid, uuid, uuid, text, uuid, uuid, uuid, uuid, numeric, text, uuid, text, text, boolean)',
    'deal_undo(uuid, uuid, uuid)',
    'deal_reopen(uuid, uuid, uuid, uuid, uuid, text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  -- Lecturas con los permisos de cada persona.
  FOREACH f IN ARRAY ARRAY['contact_deal_states(uuid[])', 'pipeline_loss_reasons(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END;
$$;

-- Estas funciones se ejecutan como disparadores.
REVOKE ALL ON FUNCTION public.record_deal_quoting() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clear_deal_closing_text() FROM PUBLIC, anon, authenticated;

INSERT INTO public.schema_release (version, bundle)
VALUES ('094', 'supabase/migrations/094_deal_closing.sql')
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
  ('094', 'docs/deploy/deal-closing.sql')
ON CONFLICT (version) DO NOTHING;
