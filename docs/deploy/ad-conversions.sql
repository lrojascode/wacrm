-- ============================================================
-- CRM — ventas a anuncios
-- Migration 096.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/ad-conversions.sql 096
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
-- ##  096_ad_conversions.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 096_ad_conversions
--
-- Una venta ganada puede avisarse a la plataforma de anuncios que trajo al
-- cliente. Nace apagado: sin ajustes guardados no cambia nada.
--
--   1. `meta_conversion_settings`: ajustes de Meta de cada empresa. Solo
--      servidor; el token va cifrado.
--   2. `conversion_events`: un envío por fila, con su estado. La propia tabla
--      es la cola. Sirve para cualquier destino.
--   3. `notifications` admite el aviso `conversion_failed`.
--   4. Anotar los envíos que tocan a partir del libro de cierres.
--   5. Reservar el siguiente, marcar que sale, anotar cómo acabó, recuperar
--      los que quedaron a medias, cancelar al deshacer y reintentar a mano.
--
-- Se aplica ANTES de desplegar. Solo añade. Necesita la 094 (el libro de cierres,
-- `deal_transitions`), la 037, la 077 y la 081. Idempotente. Ejecutar en una
-- transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
  IF to_regclass('public.deal_transitions') IS NULL THEN
    RAISE EXCEPTION 'Falta el libro de cierres (deal_transitions): aplica antes la 094';
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 1. Ajustes de Meta por empresa
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.meta_conversion_settings (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  -- Solo se envían las ventas registradas desde este instante.
  enabled_at timestamptz,
  dataset_id text CHECK (dataset_id ~ '^[0-9]{5,32}$'),
  dataset_source text CHECK (dataset_source IN ('api', 'manual')),
  -- Nulo: se usa el token de `whatsapp_config`.
  access_token_encrypted text,
  test_event_code text CHECK (test_event_code ~ '^[A-Za-z0-9_-]{1,64}$'),
  attribution_window_days integer NOT NULL DEFAULT 7 CHECK (attribution_window_days BETWEEN 1 AND 30),
  qualified_lead_enabled boolean NOT NULL DEFAULT false,
  qualified_lead_enabled_at timestamptz,
  last_check_at timestamptz,
  last_check_code text CHECK (char_length(last_check_code) <= 40),
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meta_conversion_settings_ready
    CHECK (NOT enabled OR (dataset_id IS NOT NULL AND enabled_at IS NOT NULL)),
  CONSTRAINT meta_conversion_settings_dataset
    CHECK ((dataset_id IS NULL) = (dataset_source IS NULL)),
  CONSTRAINT meta_conversion_settings_lead
    CHECK (qualified_lead_enabled = (qualified_lead_enabled_at IS NOT NULL))
);

COMMENT ON TABLE public.meta_conversion_settings IS
  'Envío de ventas a Meta por empresa (096). Apagado si no hay fila. Lo lee y lo escribe el servidor.';
COMMENT ON COLUMN public.meta_conversion_settings.access_token_encrypted IS
  'Token propio para eventos, cifrado como el de WhatsApp. Nulo: se usa el de WhatsApp.';
COMMENT ON COLUMN public.meta_conversion_settings.test_event_code IS
  'Código de la pestaña de pruebas de Meta. Con él los eventos siguen contando como reales.';
COMMENT ON COLUMN public.meta_conversion_settings.last_check_code IS
  'Resultado de la última comprobación de conexión: ok u otro código corto.';

CREATE OR REPLACE TRIGGER set_updated_at BEFORE UPDATE ON public.meta_conversion_settings
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Quién cambió qué, sin el valor del token (081).
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE
  OR UPDATE OF enabled, dataset_id, access_token_encrypted, test_event_code, attribution_window_days,
    qualified_lead_enabled
  ON public.meta_conversion_settings
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('meta_conversions',
    'enabled,dataset_id,test_event_code,attribution_window_days,qualified_lead_enabled',
    'access_token_encrypted');

ALTER TABLE public.meta_conversion_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meta_conversion_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.meta_conversion_settings TO service_role;

-- ------------------------------------------------------------
-- 2. El registro de envíos, que es también la cola
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.conversion_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  -- A quién se avisa: ’meta’. Otro destino añade su valor sin tocar la tabla.
  destination text NOT NULL CHECK (destination ~ '^[a-z][a-z_]{1,31}$'),
  event_name text NOT NULL CHECK (char_length(event_name) BETWEEN 1 AND 64),
  -- Estable por negocio y tipo: `deal-<negocio>-purchase`. Es lo que no se repite.
  event_id text NOT NULL CHECK (char_length(event_id) BETWEEN 1 AND 120),
  -- La fila del libro que lo causó.
  transition_id uuid NOT NULL REFERENCES public.deal_transitions(id) ON DELETE CASCADE,
  -- El envío sigue constando aunque el negocio se borre.
  deal_id uuid REFERENCES public.deals(id) ON DELETE SET NULL,
  -- La entrada por anuncio con la que se decidió. Se pierde si se borra el contacto.
  attribution_event_id uuid REFERENCES public.attribution_events(id) ON DELETE SET NULL,
  -- Copia del libro: lo que se vendió, sin depender de cambios posteriores.
  value numeric(12,2),
  currency text,
  is_new_customer boolean,
  -- Instante de la venta. Es el `event_time` que se envía.
  occurred_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'skipped', 'cancelled', 'failed', 'unknown')),
  reason text CHECK (reason ~ '^[a-z_]{1,40}$'),
  detail text CHECK (char_length(detail) <= 300),
  -- Ventana en días con la que se decidió.
  window_days integer,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL,
  -- Pasado este instante ya no se envía.
  deadline_at timestamptz NOT NULL,
  lease_token uuid,
  lease_until timestamptz,
  -- Cuándo salió la petición del intento en curso. Nulo: todavía no salió nada.
  dispatched_at timestamptz,
  test_event boolean NOT NULL DEFAULT false,
  request_body jsonb,
  response_body jsonb,
  http_status integer,
  error_code integer,
  error_subcode integer,
  provider_trace text CHECK (char_length(provider_trace) <= 200),
  retried_by uuid,
  retried_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  finished_at timestamptz,
  CONSTRAINT conversion_events_once_per_transition UNIQUE (transition_id, destination, event_name),
  CONSTRAINT conversion_events_end CHECK ((status IN ('pending', 'sending')) = (finished_at IS NULL)),
  CONSTRAINT conversion_events_reason
    CHECK ((status IN ('skipped', 'cancelled', 'failed', 'unknown')) = (reason IS NOT NULL)),
  CONSTRAINT conversion_events_sent CHECK ((status = 'sent') = (sent_at IS NOT NULL))
);

COMMENT ON TABLE public.conversion_events IS
  'Avisos de ventas a plataformas de anuncios (096): uno por fila, se haya enviado o no. La tabla es la cola. Solo servidor.';
COMMENT ON COLUMN public.conversion_events.request_body IS
  'Lo que se envió, con el identificador de clic recortado. Nunca el token.';
COMMENT ON COLUMN public.conversion_events.dispatched_at IS
  'Si una reserva caduca con esto relleno, la petición pudo salir: no se repite sola.';

-- Como mucho un envío vivo por negocio y evento, aunque el negocio se gane dos veces.
CREATE UNIQUE INDEX IF NOT EXISTS conversion_events_one_live
  ON public.conversion_events (account_id, destination, event_id)
  WHERE status IN ('sending', 'sent', 'unknown');
CREATE INDEX IF NOT EXISTS conversion_events_due
  ON public.conversion_events (next_attempt_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS conversion_events_leases
  ON public.conversion_events (lease_until) WHERE status = 'sending';
CREATE INDEX IF NOT EXISTS conversion_events_account_created
  ON public.conversion_events (account_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS conversion_events_deal
  ON public.conversion_events (deal_id) WHERE deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS conversion_events_attribution
  ON public.conversion_events (attribution_event_id) WHERE attribution_event_id IS NOT NULL;

-- Para anotar los envíos sin recorrer el libro entero.
CREATE INDEX IF NOT EXISTS deal_transitions_recent_closings
  ON public.deal_transitions (created_at) WHERE action IN ('won', 'quoting');

ALTER TABLE public.conversion_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.conversion_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.conversion_events TO service_role;

-- ------------------------------------------------------------
-- 3. Aviso nuevo
-- ------------------------------------------------------------

-- Parte de la lista vigente, sea cual sea, y le añade el tipo nuevo: otra
-- migración puede haberla ampliado antes.
DO $$
DECLARE
  v_def text;
  v_types text[];
BEGIN
  SELECT pg_catalog.pg_get_constraintdef(c.oid) INTO v_def
  FROM pg_catalog.pg_constraint c
  WHERE c.conname = 'notifications_type_check' AND c.conrelid = 'public.notifications'::regclass;

  SELECT array_agg(DISTINCT m[1]) INTO v_types
  FROM regexp_matches(coalesce(v_def, ''), '''([a-z_]+)''', 'g') AS m;

  IF v_types IS NULL THEN
    v_types := ARRAY['conversation_assigned', 'deal_assigned', 'task_due', 'ai_handoff', 'missed_call',
      'webhook_failing'];
  END IF;

  IF NOT ('conversion_failed' = ANY (v_types)) THEN
    v_types := v_types || 'conversion_failed'::text;
    ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
    EXECUTE format(
      'ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (%s))',
      (SELECT string_agg(quote_literal(t), ', ' ORDER BY t) FROM unnest(v_types) AS t));
  END IF;
END;
$$;

-- Avisa a los propietarios de que un envío no llegó. Como mucho un aviso al
-- día por empresa: un token caducado hace fallar todas las ventas a la vez.
CREATE OR REPLACE FUNCTION public.conversion_notify_owner(p_event uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  e public.conversion_events%ROWTYPE;
BEGIN
  SELECT * INTO e FROM public.conversion_events c WHERE c.id = p_event;
  IF NOT FOUND OR e.status NOT IN ('failed', 'unknown') THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.notifications n
      WHERE n.account_id = e.account_id AND n.type = 'conversion_failed'
        AND n.created_at > now() - interval '24 hours') THEN
    RETURN;
  END IF;

  INSERT INTO public.notifications (account_id, user_id, type, title, body, data)
  SELECT e.account_id, p.user_id, 'conversion_failed',
    'Ventas sin enviar a anuncios',
    'Hay ventas que no llegaron a la plataforma de anuncios. Revisa el registro en Ajustes, Ventas a anuncios.',
    jsonb_build_object('destination', e.destination, 'reason', e.reason)
  FROM public.profiles p
  WHERE p.account_id = e.account_id AND p.account_role::text = 'owner';
EXCEPTION WHEN OTHERS THEN
  -- El aviso nunca impide anotar el resultado.
  RAISE WARNING 'No se pudo avisar del envío %: %', p_event, SQLERRM;
END;
$$;

-- ------------------------------------------------------------
-- 4. Anotar los envíos que tocan
-- ------------------------------------------------------------

-- Una fila por cada venta (y por cada entrada en Cotizando, si la empresa lo
-- pidió) registrada desde que se encendió el envío. Repetirla no duplica.
-- Sin argumentos recorre todas las empresas; con ellos, una empresa o un negocio.
CREATE OR REPLACE FUNCTION public.meta_conversion_enqueue(p_account uuid DEFAULT NULL, p_deal uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  INSERT INTO public.conversion_events (account_id, destination, event_name, event_id, transition_id, deal_id,
    value, currency, is_new_customer, occurred_at, next_attempt_at, deadline_at)
  SELECT t.account_id, 'meta',
    CASE t.action WHEN 'won' THEN 'Purchase' ELSE 'QualifiedLead' END,
    'deal-' || t.deal_id::text || CASE t.action WHEN 'won' THEN '-purchase' ELSE '-qualified' END,
    t.id, t.deal_id,
    CASE WHEN t.action = 'won' THEN t.value END,
    CASE WHEN t.action = 'won' THEN t.currency END,
    CASE WHEN t.action = 'won' THEN t.is_new_customer END,
    t.created_at,
    -- Después del plazo de deshacer, con margen.
    CASE WHEN t.action = 'won'
      THEN coalesce(t.undo_until, t.created_at + interval '15 seconds') + interval '15 seconds'
      ELSE t.created_at + interval '30 seconds' END,
    t.created_at + interval '6 days 18 hours'
  FROM public.deal_transitions t
  JOIN public.meta_conversion_settings s ON s.account_id = t.account_id
  WHERE s.enabled
    AND t.deal_id IS NOT NULL AND t.undone_at IS NULL
    AND t.created_at > now() - interval '6 days'
    AND ((t.action = 'won' AND t.created_at >= s.enabled_at)
      OR (t.action = 'quoting' AND s.qualified_lead_enabled
        AND t.created_at >= greatest(s.enabled_at, s.qualified_lead_enabled_at)))
    AND (p_account IS NULL OR t.account_id = p_account)
    AND (p_deal IS NULL OR t.deal_id = p_deal)
    AND NOT EXISTS (SELECT 1 FROM public.conversion_events c
      WHERE c.transition_id = t.id AND c.destination = 'meta')
  ON CONFLICT (transition_id, destination, event_name) DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- La venta se deshizo: lo que esperaba ya no sale.
CREATE OR REPLACE FUNCTION public.conversion_cancel_undone(p_account uuid, p_transition uuid)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.conversion_events c
    SET status = 'cancelled', reason = 'undone', finished_at = now()
    WHERE c.account_id = p_account AND c.transition_id = p_transition AND c.status = 'pending'
      AND EXISTS (SELECT 1 FROM public.deal_transitions t
        WHERE t.id = p_transition AND t.account_id = p_account AND t.undone_at IS NOT NULL);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- ------------------------------------------------------------
-- 5. Reservar, marcar la salida y terminar
-- ------------------------------------------------------------

-- Reservas caducadas: el proceso que las tenía murió. Si no llegó a salir
-- nada, vuelven a la cola y el intento no cuenta. Si pudo salir, quedan sin
-- confirmar y no se repiten solas.
CREATE OR REPLACE FUNCTION public.conversion_recover_stale()
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_count integer;
  r record;
BEGIN
  UPDATE public.conversion_events c
    SET status = 'pending', attempts = greatest(c.attempts - 1, 0), lease_token = NULL, lease_until = NULL,
        next_attempt_at = now()
    WHERE c.status = 'sending' AND c.lease_until <= now() AND c.dispatched_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  FOR r IN
    UPDATE public.conversion_events c
      SET status = 'unknown', reason = 'no_response', detail = coalesce(c.detail, 'lease expired'),
          finished_at = now(), lease_token = NULL, lease_until = NULL
      WHERE c.status = 'sending' AND c.lease_until <= now() AND c.dispatched_at IS NOT NULL
      RETURNING c.id
  LOOP
    v_count := v_count + 1;
    PERFORM public.conversion_notify_owner(r.id);
  END LOOP;
  RETURN v_count;
END;
$$;

-- El siguiente envío que toca, ya reservado, o ninguna fila. Antes de
-- reservarlo comprueba, con la fila del libro bloqueada (el mismo bloqueo que
-- toma deshacer), que la venta sigue en pie; lo que no procede queda anotado
-- aquí mismo y se pasa al siguiente. Nunca espera un bloqueo ajeno: si una
-- fila está ocupada, la deja para la pasada siguiente.
CREATE OR REPLACE FUNCTION public.conversion_claim_due(p_lease_seconds double precision DEFAULT 120)
RETURNS SETOF public.conversion_events
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  cand record;
  e public.conversion_events%ROWTYPE;
  t public.deal_transitions%ROWTYPE;
  v_status text;
  v_reason text;
  v_deal_status text;
BEGIN
  FOR cand IN
    SELECT c.id, c.transition_id FROM public.conversion_events c
    WHERE c.status = 'pending' AND c.next_attempt_at <= now()
    ORDER BY c.next_attempt_at, c.id
    LIMIT 25
  LOOP
    SELECT * INTO t FROM public.deal_transitions x
      WHERE x.id = cand.transition_id FOR UPDATE SKIP LOCKED;
    CONTINUE WHEN NOT FOUND;
    SELECT * INTO e FROM public.conversion_events c
      WHERE c.id = cand.id AND c.status = 'pending' AND c.next_attempt_at <= now()
      FOR UPDATE SKIP LOCKED;
    CONTINUE WHEN NOT FOUND;

    v_status := NULL;
    v_reason := NULL;
    IF t.undone_at IS NOT NULL THEN
      v_status := 'cancelled'; v_reason := 'undone';
    ELSIF t.undo_until IS NOT NULL AND now() < t.undo_until + interval '10 seconds' THEN
      -- Todavía se puede deshacer: no toca.
      UPDATE public.conversion_events SET next_attempt_at = t.undo_until + interval '15 seconds' WHERE id = e.id;
      CONTINUE;
    ELSIF e.deadline_at <= now() THEN
      v_status := 'failed'; v_reason := 'expired';
    ELSE
      SELECT coalesce(d.status, 'open') INTO v_deal_status FROM public.deals d
        WHERE d.id = e.deal_id AND d.account_id = e.account_id;
      IF NOT FOUND THEN
        v_status := 'skipped'; v_reason := 'deal_deleted';
      ELSIF t.action = 'won' AND (v_deal_status <> 'won' OR EXISTS (
          SELECT 1 FROM public.deal_transitions x
          WHERE x.deal_id = e.deal_id AND x.id <> t.id AND x.undone_at IS NULL
            AND x.action IN ('won', 'lost', 'reopen') AND x.created_at > t.created_at)) THEN
        v_status := 'skipped'; v_reason := 'reopened';
      ELSIF EXISTS (SELECT 1 FROM public.conversion_events o
          WHERE o.account_id = e.account_id AND o.destination = e.destination AND o.event_id = e.event_id
            AND o.id <> e.id AND o.status IN ('sending', 'sent', 'unknown')) THEN
        v_status := 'skipped'; v_reason := 'already_sent';
      END IF;
    END IF;

    IF v_status IS NULL THEN
      BEGIN
        RETURN QUERY
          UPDATE public.conversion_events c
            SET status = 'sending', attempts = c.attempts + 1, lease_token = gen_random_uuid(),
                lease_until = now() + make_interval(secs => p_lease_seconds), dispatched_at = NULL
            WHERE c.id = e.id
            RETURNING c.*;
        RETURN;
      EXCEPTION WHEN unique_violation THEN
        -- Otra fila del mismo negocio y evento se adelantó.
        v_status := 'skipped'; v_reason := 'already_sent';
      END;
    END IF;

    UPDATE public.conversion_events
      SET status = v_status, reason = v_reason, finished_at = now(), lease_token = NULL, lease_until = NULL
      WHERE id = e.id;
    IF v_status = 'failed' THEN PERFORM public.conversion_notify_owner(e.id); END IF;
  END LOOP;
END;
$$;

-- Justo antes de llamar al proveedor: deja dicho que la petición sale y qué
-- lleva. Devuelve false si la reserva ya no es de quien llama o pasó la fecha
-- límite: entonces NO se envía.
CREATE OR REPLACE FUNCTION public.conversion_mark_dispatched(
  p_id uuid, p_token uuid, p_attribution uuid, p_request jsonb,
  p_test boolean DEFAULT false, p_window_days integer DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  UPDATE public.conversion_events
    SET dispatched_at = now(), attribution_event_id = p_attribution, request_body = p_request,
        test_event = coalesce(p_test, false), window_days = p_window_days,
        response_body = NULL, http_status = NULL, error_code = NULL, error_subcode = NULL, provider_trace = NULL
    WHERE id = p_id AND lease_token = p_token AND status = 'sending'
      AND lease_until > now() AND deadline_at > now();
  RETURN FOUND;
END;
$$;

-- Anota cómo acabó un intento. `p_outcome`:
--   sent     el proveedor lo aceptó.
--   skipped  una regla dice que no se envía (`p_reason`).
--   failed   no se pudo y repetir no sirve (`p_reason`).
--   unknown  pudo salir y no hubo respuesta (`p_reason`).
--   retry    error temporal: vuelve a pendiente con espera creciente (1 min,
--            5 min, 30 min, 2 h, o `p_retry_seconds`). Al quinto intento, o si
--            el siguiente caería después de la fecha límite, queda fallido.
-- Devuelve el estado en que quedó, o NULL si la reserva ya es de otro (no
-- cambió nada). Un `failed` o `unknown` avisa al propietario.
CREATE OR REPLACE FUNCTION public.conversion_finish(
  p_id uuid, p_token uuid, p_outcome text,
  p_reason text DEFAULT NULL, p_detail text DEFAULT NULL, p_retry_seconds double precision DEFAULT NULL,
  p_attribution uuid DEFAULT NULL, p_window_days integer DEFAULT NULL,
  p_response jsonb DEFAULT NULL, p_http_status integer DEFAULT NULL,
  p_error_code integer DEFAULT NULL, p_error_subcode integer DEFAULT NULL, p_trace text DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  e public.conversion_events%ROWTYPE;
  v_status text;
  v_reason text := p_reason;
  v_next timestamptz;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('sent', 'skipped', 'failed', 'unknown', 'retry') THEN
    RAISE EXCEPTION 'Unknown conversion outcome' USING ERRCODE = '22023';
  END IF;
  IF p_outcome IN ('skipped', 'failed', 'unknown') AND p_reason IS NULL THEN
    RAISE EXCEPTION 'A reason is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO e FROM public.conversion_events c
    WHERE c.id = p_id AND c.lease_token = p_token AND c.status = 'sending' FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  v_status := p_outcome;
  IF p_outcome = 'sent' THEN
    v_reason := NULL;
  ELSIF p_outcome = 'retry' THEN
    v_next := now() + make_interval(secs => coalesce(p_retry_seconds,
      (ARRAY[60, 300, 1800, 7200])[least(greatest(e.attempts, 1), 4)]::double precision));
    IF e.attempts >= 5 THEN
      v_status := 'failed'; v_reason := 'retries_exhausted';
    ELSIF v_next >= e.deadline_at THEN
      v_status := 'failed'; v_reason := 'expired';
    ELSE
      v_status := 'pending'; v_reason := NULL;
    END IF;
  END IF;

  UPDATE public.conversion_events c SET
      status = v_status,
      reason = v_reason,
      detail = left(p_detail, 300),
      next_attempt_at = CASE WHEN v_status = 'pending' THEN v_next ELSE c.next_attempt_at END,
      attribution_event_id = coalesce(p_attribution, c.attribution_event_id),
      window_days = coalesce(p_window_days, c.window_days),
      response_body = coalesce(p_response, c.response_body),
      http_status = coalesce(p_http_status, c.http_status),
      error_code = p_error_code,
      error_subcode = p_error_subcode,
      provider_trace = coalesce(left(p_trace, 200), c.provider_trace),
      sent_at = CASE WHEN v_status = 'sent' THEN now() END,
      finished_at = CASE WHEN v_status = 'pending' THEN NULL ELSE now() END,
      lease_token = NULL, lease_until = NULL
    WHERE c.id = e.id;

  IF v_status IN ('failed', 'unknown') THEN PERFORM public.conversion_notify_owner(e.id); END IF;
  RETURN v_status;
END;
$$;

-- El propietario pide repetir un envío fallido o sin confirmar. Devuelve ok,
-- not_found, not_retryable, expired o already_sent.
CREATE OR REPLACE FUNCTION public.conversion_retry(p_account uuid, p_id uuid, p_actor uuid)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  e public.conversion_events%ROWTYPE;
BEGIN
  SELECT * INTO e FROM public.conversion_events c
    WHERE c.id = p_id AND c.account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF e.status NOT IN ('failed', 'unknown') THEN RETURN 'not_retryable'; END IF;
  IF e.deadline_at <= now() THEN RETURN 'expired'; END IF;
  IF EXISTS (SELECT 1 FROM public.conversion_events o
      WHERE o.account_id = e.account_id AND o.destination = e.destination AND o.event_id = e.event_id
        AND o.id <> e.id AND o.status IN ('sending', 'sent', 'unknown')) THEN
    RETURN 'already_sent';
  END IF;

  UPDATE public.conversion_events
    SET status = 'pending', reason = NULL, attempts = 0, next_attempt_at = now(), finished_at = NULL,
        dispatched_at = NULL, lease_token = NULL, lease_until = NULL, retried_by = p_actor, retried_at = now()
    WHERE id = e.id;
  RETURN 'ok';
END;
$$;

-- ------------------------------------------------------------
-- 6. Solo el servidor
-- ------------------------------------------------------------

DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'conversion_notify_owner(uuid)',
    'meta_conversion_enqueue(uuid, uuid)',
    'conversion_cancel_undone(uuid, uuid)',
    'conversion_recover_stale()',
    'conversion_claim_due(double precision)',
    'conversion_mark_dispatched(uuid, uuid, uuid, jsonb, boolean, integer)',
    'conversion_finish(uuid, uuid, text, text, text, double precision, uuid, integer, jsonb, integer, integer, integer, text)',
    'conversion_retry(uuid, uuid, uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END;
$$;

INSERT INTO public.schema_release (version, bundle)
VALUES ('096', 'supabase/migrations/096_ad_conversions.sql')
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
  ('096', 'docs/deploy/ad-conversions.sql')
ON CONFLICT (version) DO NOTHING;
