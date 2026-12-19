-- ============================================================
-- CRM — horario de atencion y aviso fuera de horario
-- Migration 093.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/business-hours.sql 093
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
-- ##  093_business_hours.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 093_business_hours
--
-- Horario de atención de la empresa y aviso automático fuera de horario.
--
--   1. `business_hours`: horario semanal, texto del aviso y cierre temporal.
--      Una fila por empresa. Solo el servidor la lee y la escribe.
--   2. `away_notices`: qué aviso salió en cada chat y hasta cuándo vale.
--   3. `messages.away_notice`: marca el mensaje del aviso, igual que
--      `ai_generated` marca los de la IA.
--   4. `claim_away_notice`: reserva el aviso de un chat para un cierre. Dos
--      mensajes seguidos o una entrega repetida reservan una sola vez.
--   5. El aviso no cuenta como respuesta del equipo: el chat sigue «sin
--      responder» y el tiempo de respuesta del panel no lo mira.
--
-- Se aplica ANTES de desplegar. La aplicación anterior sigue igual: dos
-- tablas que no usa, una columna con valor por defecto y dos funciones que dan
-- el mismo resultado mientras no exista ningún aviso. Idempotente. Ejecutar
-- en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Horario de atención
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.business_hours (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  schedule jsonb NOT NULL DEFAULT '{"1":[],"2":[],"3":[],"4":[],"5":[],"6":[],"7":[]}'::jsonb,
  away_enabled boolean NOT NULL DEFAULT false,
  away_message text NOT NULL DEFAULT '',
  closed_from timestamptz,
  closed_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT business_hours_schedule_object CHECK (jsonb_typeof(schedule) = 'object'),
  CONSTRAINT business_hours_message_length CHECK (char_length(away_message) <= 1000),
  CONSTRAINT business_hours_message_present CHECK (NOT away_enabled OR btrim(away_message) <> ''),
  CONSTRAINT business_hours_pause CHECK (
    (closed_from IS NULL) = (closed_until IS NULL)
    AND (closed_until IS NULL OR closed_until > closed_from))
);

COMMENT ON TABLE public.business_hours IS
  'Horario de atención por mensajes y aviso fuera de horario (093). Una fila por empresa. La zona es accounts.timezone. Solo el servidor.';
COMMENT ON COLUMN public.business_hours.schedule IS
  'Claves "1" (lunes) a "7" (domingo); cada una, una lista de hasta tres tramos {"from":"HH:mm","to":"HH:mm"}. "to" puede ser "24:00"; si no es posterior a "from", el tramo termina al día siguiente. Lo valida el servidor.';
COMMENT ON COLUMN public.business_hours.closed_from IS
  'Cierre temporal: desde cuándo. Nulo junto con closed_until cuando no hay ninguno.';

ALTER TABLE public.business_hours ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_hours FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_hours TO service_role;

-- Quién cambió el horario o el texto queda en audit_log (081).
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE
  OR UPDATE OF schedule, away_enabled, away_message, closed_from, closed_until ON public.business_hours
  FOR EACH ROW EXECUTE FUNCTION public.audit_row(
    'business_hours', 'away_enabled,schedule,away_message,closed_from,closed_until', '');

-- ------------------------------------------------------------
-- 2. Avisos enviados
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.away_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  trigger_wamid text NOT NULL,
  closed_since timestamptz NOT NULL,
  closed_until timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'claimed',
  whatsapp_message_id text,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CONSTRAINT away_notices_status CHECK (status IN ('claimed', 'sent', 'failed', 'unconfirmed')),
  CONSTRAINT away_notices_error_code CHECK (error_code ~ '^[a-z_]{1,40}$'),
  CONSTRAINT away_notices_period CHECK (closed_until > closed_since)
);

COMMENT ON TABLE public.away_notices IS
  'Un aviso fuera de horario por chat y cierre (093). Mientras closed_until sea futuro y el estado no sea failed, ese chat no recibe otro. Sin texto del cliente. Solo el servidor.';
COMMENT ON COLUMN public.away_notices.trigger_wamid IS
  'Mensaje del cliente que lo provocó. Un mensaje provoca un aviso como mucho.';
COMMENT ON COLUMN public.away_notices.status IS
  'claimed: reservado, todavía sin respuesta de Meta. sent: Meta lo aceptó. failed: no salió; el siguiente mensaje del cliente puede intentarlo. unconfirmed: no se sabe si salió; no se repite.';

CREATE UNIQUE INDEX IF NOT EXISTS away_notices_message
  ON public.away_notices (account_id, trigger_wamid);
CREATE INDEX IF NOT EXISTS away_notices_conversation
  ON public.away_notices (conversation_id, closed_until DESC);

ALTER TABLE public.away_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.away_notices FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.away_notices TO service_role;

-- ------------------------------------------------------------
-- 3. Marca en el mensaje
-- ------------------------------------------------------------

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS away_notice boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.messages.away_notice IS
  'true: es el aviso automático fuera de horario (093). Va con sender_type bot y no cuenta como respuesta del equipo.';

-- ------------------------------------------------------------
-- 4. Reservar el aviso de un chat
-- ------------------------------------------------------------

-- Devuelve siempre una fila: `notice_id` si se reservó, o `skipped` con el
-- motivo. La conversación queda bloqueada mientras decide, así que dos
-- mensajes a la vez reservan uno solo. `p_now` lo pasa el servidor.
CREATE OR REPLACE FUNCTION public.claim_away_notice(
  p_account uuid,
  p_conversation uuid,
  p_contact uuid,
  p_wamid text,
  p_now timestamptz,
  p_closed_since timestamptz,
  p_closed_until timestamptz
) RETURNS TABLE(notice_id uuid, skipped text)
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF p_closed_since > p_now OR p_closed_until <= p_now THEN
    RETURN QUERY SELECT NULL::uuid, 'invalid_period'::text;
    RETURN;
  END IF;

  PERFORM 1 FROM public.conversations c
    WHERE c.id = p_conversation AND c.account_id = p_account AND c.contact_id = p_contact
    FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::uuid, 'conversation_not_found'::text;
    RETURN;
  END IF;

  -- Lo de hace más de 90 días de este chat ya no decide nada.
  DELETE FROM public.away_notices n
    WHERE n.conversation_id = p_conversation AND n.created_at < p_now - interval '90 days';

  IF EXISTS (
    SELECT 1 FROM public.away_notices n
    WHERE n.conversation_id = p_conversation AND n.account_id = p_account
      AND n.status IN ('claimed', 'sent', 'unconfirmed') AND n.closed_until > p_now
  ) THEN
    RETURN QUERY SELECT NULL::uuid, 'already_notified'::text;
    RETURN;
  END IF;

  -- Alguien del equipo ya escribió durante este cierre.
  IF EXISTS (
    SELECT 1 FROM public.messages m
    WHERE m.conversation_id = p_conversation AND m.sender_type = 'agent'
      AND m.status <> 'failed' AND m.created_at >= p_closed_since
  ) THEN
    RETURN QUERY SELECT NULL::uuid, 'agent_replied'::text;
    RETURN;
  END IF;

  INSERT INTO public.away_notices (account_id, conversation_id, trigger_wamid, closed_since, closed_until)
  VALUES (p_account, p_conversation, p_wamid, p_closed_since, p_closed_until)
  ON CONFLICT (account_id, trigger_wamid) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RETURN QUERY SELECT NULL::uuid, 'duplicate_message'::text;
    RETURN;
  END IF;

  RETURN QUERY SELECT v_id, NULL::text;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_away_notice(uuid, uuid, uuid, text, timestamptz, timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_away_notice(uuid, uuid, uuid, text, timestamptz, timestamptz, timestamptz)
  TO service_role;

-- ------------------------------------------------------------
-- 5. El aviso no es una respuesta
-- ------------------------------------------------------------

-- Igual que en la 069, salvo que el aviso no cambia quién escribió el último:
-- el chat sigue esperando al equipo y aparece en «sin responder».
CREATE OR REPLACE FUNCTION public.update_inbox_message_direction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.content_type = 'call' OR NEW.sender_type IS NULL OR NEW.away_notice THEN RETURN NEW; END IF;
  UPDATE public.conversations
    SET last_inbox_message_at = NEW.created_at, last_inbox_message_id = NEW.id, last_inbox_sender = NEW.sender_type
  WHERE id = NEW.conversation_id AND (last_inbox_message_at IS NULL
    OR (last_inbox_message_at, last_inbox_message_id) < (NEW.created_at, NEW.id));
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.update_inbox_message_direction() FROM PUBLIC, anon, authenticated;

-- Igual que en la 084, salvo la línea `AND NOT m.away_notice`: el tiempo de
-- respuesta mide cuánto tarda el equipo, no cuánto tarda el aviso.
CREATE OR REPLACE FUNCTION public.dashboard_response_time() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (SELECT * FROM public.report_scope()),
  recent AS (
    SELECT m.conversation_id, m.created_at, m.id, m.sender_type = 'customer' AS inbound,
      lag(m.sender_type = 'customer') OVER thread AS previous
    FROM public.messages m
    WHERE m.created_at >= (SELECT (today - interval '13 days') AT TIME ZONE time_zone FROM me)
      AND NOT m.away_notice
    WINDOW thread AS (PARTITION BY m.conversation_id ORDER BY m.created_at, m.id)
  ), turns AS (
    SELECT inbound, created_at,
      lead(created_at) OVER (PARTITION BY conversation_id ORDER BY created_at, id) AS answered_at
    FROM recent WHERE inbound IS DISTINCT FROM previous
  ), samples AS (
    SELECT t.created_at AT TIME ZONE me.time_zone AS asked,
      extract(epoch FROM t.answered_at - t.created_at)::double precision / 60 AS minutes,
      date_trunc('week', me.today) AS week
    FROM turns t CROSS JOIN me WHERE t.inbound AND t.answered_at IS NOT NULL
  ), days AS (
    SELECT extract(isodow FROM asked)::int - 1 AS dow, avg(minutes) AS minutes, count(*) AS samples
    FROM samples GROUP BY 1
  )
  SELECT jsonb_build_object(
    'days', (SELECT jsonb_agg(jsonb_build_object(
      'dow', n, 'minutes', days.minutes, 'samples', coalesce(days.samples, 0)) ORDER BY n)
      FROM generate_series(0, 6) n LEFT JOIN days ON days.dow = n),
    'this_week', (SELECT avg(minutes) FROM samples WHERE asked >= week),
    'last_week', (SELECT avg(minutes) FROM samples WHERE asked < week AND asked >= week - interval '7 days')
  );
$$;
REVOKE ALL ON FUNCTION public.dashboard_response_time() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dashboard_response_time() TO authenticated, service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('093', 'supabase/migrations/093_business_hours.sql')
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
  ('093', 'docs/deploy/business-hours.sql')
ON CONFLICT (version) DO NOTHING;
