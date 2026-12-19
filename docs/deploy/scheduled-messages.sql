-- ============================================================
-- CRM — mensajes programados
-- Migration 091.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/scheduled-messages.sql 091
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
-- ##  091_scheduled_messages.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 091_scheduled_messages
--
-- Mensajes programados: un texto que una persona deja escrito para que el
-- servidor lo envíe a una hora, dentro de la ventana de 24 horas.
--
--   1. `scheduled_messages`: un mensaje por fila. Lo lee quien puede leer
--      conversaciones; solo lo escribe el servidor. La propia tabla es la
--      cola: una reserva con caducidad impide enviarlo dos veces.
--   2. Reservar el siguiente que toca, o uno concreto, y anotar cómo acabó.
--      Si no se envió, avisa a quien lo programó.
--   3. `notifications` admite el aviso `scheduled_message_failed`.
--   4. `purge_technical_records` borra los terminados hace más de 30 días.
--
-- Se aplica ANTES de desplegar. Solo añade: la aplicación anterior no usa
-- nada de esto. Necesita la 061, la 073, la 077 y la 081. Idempotente.
-- Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Tabla
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.scheduled_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  content_text text NOT NULL CHECK (char_length(content_text) <= 4096),
  scheduled_at timestamptz NOT NULL,
  anchor_customer_at timestamptz NOT NULL,
  cancel_on_reply boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'cancelled', 'failed')),
  reason text CHECK (reason IN (
    'user', 'customer_replied', 'author_removed', 'window_closed', 'too_late',
    'meta_rejected', 'unconfirmed', 'whatsapp_not_configured', 'unreachable', 'internal')),
  failure_detail text CHECK (char_length(failure_detail) <= 300),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL,
  lease_token uuid,
  lease_until timestamptz,
  sent_message_id uuid,
  dismissed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  -- Nunca después del cierre de la ventana, lo pida quien lo pida.
  CONSTRAINT scheduled_messages_inside_window
    CHECK (scheduled_at <= anchor_customer_at + interval '24 hours'),
  CONSTRAINT scheduled_messages_text CHECK (status = 'sent' OR btrim(content_text) <> ''),
  CONSTRAINT scheduled_messages_end CHECK ((status IN ('pending', 'sending')) = (finished_at IS NULL)),
  CONSTRAINT scheduled_messages_reason CHECK ((status IN ('cancelled', 'failed')) = (reason IS NOT NULL))
);

COMMENT ON TABLE public.scheduled_messages IS
  'Mensajes de texto programados por una persona (091). Los escribe el servidor. Al enviarse se vacía el texto: ya está en messages.';
COMMENT ON COLUMN public.scheduled_messages.created_by IS
  'Quién lo programó. Nulo si su cuenta ya no existe: entonces no se envía.';
COMMENT ON COLUMN public.scheduled_messages.anchor_customer_at IS
  'Hora del último mensaje del cliente cuando se programó o se editó. La ventana cierra 24 horas después.';
COMMENT ON COLUMN public.scheduled_messages.next_attempt_at IS
  'Cuándo toca el siguiente intento: la hora programada, o más tarde tras un fallo que se reintenta.';
COMMENT ON COLUMN public.scheduled_messages.sent_message_id IS
  'Id del mensaje que resultó. Sin clave foránea: su guardado puede ir diferido.';
COMMENT ON COLUMN public.scheduled_messages.dismissed_at IS
  'Cuándo alguien descartó el aviso de que no se envió.';

CREATE INDEX IF NOT EXISTS scheduled_messages_due
  ON public.scheduled_messages (next_attempt_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS scheduled_messages_leases
  ON public.scheduled_messages (lease_until) WHERE status = 'sending';
CREATE INDEX IF NOT EXISTS scheduled_messages_conversation
  ON public.scheduled_messages (conversation_id);
CREATE INDEX IF NOT EXISTS scheduled_messages_account_open
  ON public.scheduled_messages (account_id, scheduled_at) WHERE status IN ('pending', 'sending');
CREATE INDEX IF NOT EXISTS scheduled_messages_finished
  ON public.scheduled_messages (finished_at) WHERE status IN ('sent', 'cancelled', 'failed');

-- La conversación y el autor son de la misma empresa que la fila (073).
CREATE OR REPLACE TRIGGER enforce_same_account
  BEFORE INSERT OR UPDATE OF account_id, conversation_id, created_by ON public.scheduled_messages
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_account(
    'account_id', 'conversation_id:conversation', 'created_by:user');

ALTER TABLE public.scheduled_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scheduled_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.scheduled_messages TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.scheduled_messages TO service_role;

DROP POLICY IF EXISTS scheduled_messages_select ON public.scheduled_messages;
CREATE POLICY scheduled_messages_select ON public.scheduled_messages FOR SELECT TO authenticated
  USING (account_id = (SELECT public.permitted_account('conversations.read')));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime')
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'scheduled_messages')
  THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.scheduled_messages;
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 2. Reservar y terminar
-- ------------------------------------------------------------

-- El siguiente que toca: uno pendiente y vencido, o uno cuya reserva caducó
-- porque el proceso que lo tenía murió. Dos llamadas a la vez no reciben el
-- mismo. Sin filas si no hay ninguno.
CREATE OR REPLACE FUNCTION public.claim_due_scheduled_message(p_lease_seconds double precision DEFAULT 120)
RETURNS SETOF public.scheduled_messages
LANGUAGE sql
SET search_path = ''
AS $$
  UPDATE public.scheduled_messages s
    SET status = 'sending', attempts = s.attempts + 1, lease_token = gen_random_uuid(),
        lease_until = now() + make_interval(secs => p_lease_seconds)
    WHERE s.id = (
      SELECT c.id FROM public.scheduled_messages c
      WHERE (c.status = 'pending' AND c.next_attempt_at <= now())
         OR (c.status = 'sending' AND c.lease_until <= now())
      ORDER BY c.next_attempt_at, c.id
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING s.*;
$$;

-- Uno concreto, para «Enviar ahora». Sin filas si no es de esa empresa o ya
-- no está pendiente.
CREATE OR REPLACE FUNCTION public.claim_scheduled_message_now(
  p_account uuid, p_id uuid, p_lease_seconds double precision DEFAULT 120
) RETURNS SETOF public.scheduled_messages
LANGUAGE sql
SET search_path = ''
AS $$
  UPDATE public.scheduled_messages s
    SET status = 'sending', attempts = s.attempts + 1, lease_token = gen_random_uuid(),
        lease_until = now() + make_interval(secs => p_lease_seconds)
    WHERE s.id = p_id AND s.account_id = p_account AND s.status = 'pending'
    RETURNING s.*;
$$;

-- Anota cómo acabó un intento. `p_outcome`:
--   sent       enviado; vacía el texto.
--   cancelled  no se envía por una regla (`p_reason`).
--   failed     no se pudo enviar (`p_reason`, `p_detail`).
--   retry      vuelve a pendiente; se reintenta dentro de `p_retry_seconds`.
--   release    vuelve a pendiente a su hora, sin contar el intento.
-- Con `p_notify`, un `cancelled` o `failed` avisa a quien lo programó o, si
-- ya no está en la empresa, a quien tiene asignado el chat.
-- Devuelve false si la reserva ya es de otro: entonces no cambió nada.
CREATE OR REPLACE FUNCTION public.finish_scheduled_message(
  p_id uuid, p_token uuid, p_outcome text,
  p_reason text DEFAULT NULL, p_detail text DEFAULT NULL, p_message uuid DEFAULT NULL,
  p_retry_seconds double precision DEFAULT 0, p_notify boolean DEFAULT true
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  s public.scheduled_messages%ROWTYPE;
  v_recipient uuid;
  v_contact uuid;
  v_contact_name text;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('sent', 'cancelled', 'failed', 'retry', 'release') THEN
    RAISE EXCEPTION 'Unknown scheduled message outcome' USING ERRCODE = '22023';
  END IF;
  IF p_outcome IN ('cancelled', 'failed') AND p_reason IS NULL THEN
    RAISE EXCEPTION 'A reason is required' USING ERRCODE = '22023';
  END IF;

  UPDATE public.scheduled_messages m SET
      status = CASE WHEN p_outcome IN ('retry', 'release') THEN 'pending' ELSE p_outcome END,
      reason = CASE WHEN p_outcome IN ('cancelled', 'failed') THEN p_reason END,
      failure_detail = CASE WHEN p_outcome = 'sent' THEN NULL
        ELSE coalesce(left(p_detail, 300), m.failure_detail) END,
      content_text = CASE WHEN p_outcome = 'sent' THEN '' ELSE m.content_text END,
      sent_message_id = CASE WHEN p_outcome = 'sent' THEN p_message ELSE m.sent_message_id END,
      attempts = CASE WHEN p_outcome = 'release' THEN greatest(m.attempts - 1, 0) ELSE m.attempts END,
      next_attempt_at = CASE p_outcome
        WHEN 'retry' THEN now() + make_interval(secs => p_retry_seconds)
        WHEN 'release' THEN greatest(m.scheduled_at, now())
        ELSE m.next_attempt_at END,
      finished_at = CASE WHEN p_outcome IN ('sent', 'cancelled', 'failed') THEN now() END,
      lease_token = NULL, lease_until = NULL
    WHERE m.id = p_id AND m.lease_token = p_token AND m.status = 'sending'
    RETURNING m.* INTO s;
  IF NOT FOUND THEN RETURN false; END IF;

  IF p_notify AND p_outcome IN ('cancelled', 'failed') THEN
    BEGIN
      SELECT c.contact_id,
          CASE WHEN author.user_id IS NOT NULL THEN author.user_id ELSE assignee.user_id END
        INTO v_contact, v_recipient
        FROM public.conversations c
        LEFT JOIN public.profiles author
          ON author.user_id = s.created_by AND author.account_id = s.account_id
        LEFT JOIN public.profiles assignee
          ON assignee.user_id = c.assigned_agent_id AND assignee.account_id = s.account_id
        WHERE c.id = s.conversation_id AND c.account_id = s.account_id;
      IF v_recipient IS NOT NULL THEN
        SELECT coalesce(nullif(k.name, ''), k.phone) INTO v_contact_name
          FROM public.contacts k WHERE k.id = v_contact AND k.account_id = s.account_id;
        INSERT INTO public.notifications
          (account_id, user_id, type, conversation_id, contact_id, title, body, data)
        VALUES (s.account_id, v_recipient, 'scheduled_message_failed', s.conversation_id, v_contact,
          'Mensaje programado no enviado',
          'El mensaje programado para ' || coalesce(v_contact_name, 'un contacto') || ' no se envió.',
          jsonb_strip_nulls(jsonb_build_object('reason', p_reason, 'contact_name', v_contact_name)));
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- El aviso nunca impide anotar el resultado.
      RAISE WARNING 'Failed to notify about scheduled message %: %', s.id, SQLERRM;
    END;
  END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_due_scheduled_message(double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_scheduled_message_now(uuid, uuid, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_scheduled_message(uuid, uuid, text, text, text, uuid, double precision, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_scheduled_message(double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_scheduled_message_now(uuid, uuid, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_scheduled_message(uuid, uuid, text, text, text, uuid, double precision, boolean)
  TO service_role;

-- ------------------------------------------------------------
-- 3. Aviso
-- ------------------------------------------------------------

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'deal_assigned', 'task_due', 'ai_handoff', 'missed_call',
    'webhook_failing', 'scheduled_message_failed'));

-- ------------------------------------------------------------
-- 4. Plazo: igual que en la 081, más los mensajes programados terminados.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.purge_technical_records(p_kind text, p_limit integer DEFAULT 1000)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_before timestamptz := now() - interval '90 days';
  v_count integer;
BEGIN
  CASE p_kind
  WHEN 'automation_pending_executions' THEN
    DELETE FROM public.automation_pending_executions WHERE id IN (
      SELECT id FROM public.automation_pending_executions
      WHERE status IN ('done', 'failed', 'cancelled') AND run_at < v_before LIMIT p_limit);
  WHEN 'automation_logs' THEN
    DELETE FROM public.automation_logs WHERE id IN (
      SELECT l.id FROM public.automation_logs l
      WHERE l.created_at < v_before
        -- Una espera larga sigue necesitando su historial.
        AND NOT EXISTS (SELECT 1 FROM public.automation_pending_executions e
          WHERE e.log_id = l.id AND e.status IN ('pending', 'running')) LIMIT p_limit);
  WHEN 'flow_run_events' THEN
    DELETE FROM public.flow_run_events WHERE id IN (
      SELECT e.id FROM public.flow_run_events e JOIN public.flow_runs r ON r.id = e.flow_run_id
      WHERE e.created_at < v_before AND r.status <> 'active' LIMIT p_limit);
  WHEN 'flow_run_vars' THEN
    -- La ejecución se conserva para las cifras; lo que escribió el cliente, no.
    UPDATE public.flow_runs SET vars = '{}'::jsonb WHERE id IN (
      SELECT id FROM public.flow_runs
      WHERE status <> 'active' AND vars <> '{}'::jsonb AND last_advanced_at < v_before LIMIT p_limit);
  WHEN 'notifications' THEN
    DELETE FROM public.notifications WHERE id IN (
      SELECT id FROM public.notifications WHERE created_at < v_before LIMIT p_limit);
  WHEN 'ai_reply_dispatches' THEN
    DELETE FROM public.ai_reply_dispatches WHERE id IN (
      SELECT id FROM public.ai_reply_dispatches WHERE created_at < v_before LIMIT p_limit);
  WHEN 'ai_conversation_state_events' THEN
    DELETE FROM public.ai_conversation_state_events WHERE id IN (
      SELECT id FROM public.ai_conversation_state_events WHERE created_at < v_before LIMIT p_limit);
  WHEN 'call_sdp' THEN
    -- Descripción técnica de la llamada, con direcciones de red.
    UPDATE public.call_sessions SET offer_sdp = '', answer_sdp = NULL, outgoing_sdp_answer = NULL WHERE id IN (
      SELECT id FROM public.call_sessions
      WHERE status IN ('ended', 'rejected', 'failed') AND created_at < v_before
        AND (offer_sdp <> '' OR answer_sdp IS NOT NULL OR outgoing_sdp_answer IS NOT NULL) LIMIT p_limit);
  WHEN 'pending_message_statuses' THEN
    -- Mismo plazo que la 075, también para empresas que ya no reciben estados.
    DELETE FROM public.pending_message_statuses WHERE (account_id, wamid) IN (
      SELECT account_id, wamid FROM public.pending_message_statuses
      WHERE received_at < now() - interval '1 day' LIMIT p_limit);
  WHEN 'background_jobs' THEN
    -- Cola de la 078, que puede no estar. Lo pendiente o en curso no se toca.
    IF to_regclass('public.background_jobs') IS NULL THEN RETURN 0; END IF;
    DELETE FROM public.background_jobs WHERE id IN (
      SELECT id FROM public.background_jobs
      WHERE (status = 'done' AND finished_at < now() - interval '7 days')
         OR (status = 'failed' AND finished_at < now() - interval '30 days') LIMIT p_limit);
  WHEN 'send_requests' THEN
    -- Claves de repetición de la 079, que puede no estar. Sin contenido.
    IF to_regclass('public.send_requests') IS NULL THEN RETURN 0; END IF;
    DELETE FROM public.send_requests WHERE id IN (
      SELECT id FROM public.send_requests WHERE created_at < now() - interval '7 days' LIMIT p_limit);
  WHEN 'scheduled_messages' THEN
    -- Mensajes programados terminados. Lo pendiente o en curso no se toca.
    DELETE FROM public.scheduled_messages WHERE id IN (
      SELECT id FROM public.scheduled_messages
      WHERE status IN ('sent', 'cancelled', 'failed') AND finished_at < now() - interval '30 days' LIMIT p_limit);
  WHEN 'ai_usage_log' THEN
    -- Consumo, sin contenido de clientes: 13 meses, para comparar con el año anterior.
    DELETE FROM public.ai_usage_log WHERE id IN (
      SELECT id FROM public.ai_usage_log WHERE created_at < now() - interval '13 months' LIMIT p_limit);
  WHEN 'audit_log' THEN
    DELETE FROM public.audit_log WHERE id IN (
      SELECT id FROM public.audit_log WHERE created_at < now() - interval '2 years' LIMIT p_limit);
  ELSE
    RAISE EXCEPTION 'Unknown record kind: %', p_kind USING ERRCODE = '22023';
  END CASE;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.purge_technical_records(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_technical_records(text, integer) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('091', 'supabase/migrations/091_scheduled_messages.sql')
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
  ('091', 'docs/deploy/scheduled-messages.sql')
ON CONFLICT (version) DO NOTHING;
