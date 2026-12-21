-- ============================================================
-- CRM — análisis de pérdidas con IA
-- Migration 101.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/loss-analysis.sql 101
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
-- ##  101_loss_analysis.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 101_loss_analysis
--
-- Análisis de pérdidas con IA, apagado mientras cada empresa no lo encienda:
--
--   1. `loss_analysis_settings`: el interruptor, el análisis semanal y los
--      topes de cada empresa.
--   2. `loss_analysis_runs` y `loss_analysis_items`: cada análisis y lo que se
--      concluyó de cada chat leído. Se guardan la categoría y una cita corta,
--      nunca el chat.
--   3. Elegir la muestra, empezar un análisis y leer su resultado.
--   4. `ai_usage_log` admite el modo `loss_analysis`.
--
-- Se aplica ANTES de desplegar. Solo añade: la aplicación anterior no usa
-- nada de esto y sigue igual. Necesita la 100 (`loss_report_facts`).
-- Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
  IF to_regprocedure('public.loss_report_facts(uuid, timestamptz, timestamptz, uuid, uuid, boolean)') IS NULL THEN
    RAISE EXCEPTION 'Falta la migración del informe de pérdidas: aplícala antes que esta';
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 1. Ajustes por empresa
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.loss_analysis_settings (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  weekly_enabled boolean NOT NULL DEFAULT false,
  sample_size integer NOT NULL DEFAULT 60 CHECK (sample_size BETWEEN 10 AND 200),
  token_budget integer NOT NULL DEFAULT 300000 CHECK (token_budget BETWEEN 50000 AND 2000000),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- El análisis semanal no puede quedar encendido con el análisis apagado.
  CONSTRAINT loss_analysis_weekly_needs_enabled CHECK (enabled OR NOT weekly_enabled)
);
COMMENT ON TABLE public.loss_analysis_settings IS
  'Análisis de pérdidas con IA de cada empresa (101). Sin fila, apagado. Solo lo lee y escribe el servidor.';

ALTER TABLE public.loss_analysis_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.loss_analysis_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.loss_analysis_settings TO service_role;

-- Quién lo encendió o cambió un tope queda en audit_log (081).
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE
  OR UPDATE OF enabled, weekly_enabled, sample_size, token_budget ON public.loss_analysis_settings
  FOR EACH ROW EXECUTE FUNCTION public.audit_row(
    'loss_analysis', 'enabled,weekly_enabled,sample_size,token_budget', '');

-- ------------------------------------------------------------
-- 2. Cada análisis
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.loss_analysis_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  origin text NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual', 'weekly')),
  requested_by uuid,
  period_from date NOT NULL,
  period_to date NOT NULL,
  -- Sin clave foránea: NULL son todos los embudos, y el análisis sobrevive al embudo.
  pipeline_id uuid,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed', 'stopped')),
  -- budget, requested, disabled, invalid_key, not_configured, key_unreadable,
  -- provider_unavailable, interrupted, no_results
  stop_reason text CHECK (stop_reason ~ '^[a-z_]{1,40}$'),
  lost_total integer NOT NULL DEFAULT 0,
  eligible_total integer NOT NULL DEFAULT 0,
  sample_total integer NOT NULL DEFAULT 0,
  tokens_estimated integer NOT NULL DEFAULT 0,
  token_budget integer NOT NULL,
  provider text,
  model text,
  -- Última vez que avanzó: un análisis que deja de moverse no bloquea el siguiente.
  heartbeat_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  CONSTRAINT loss_analysis_runs_request UNIQUE (account_id, request_id),
  CONSTRAINT loss_analysis_runs_period CHECK (period_to >= period_from AND period_to - period_from <= 91)
);
COMMENT ON TABLE public.loss_analysis_runs IS
  'Análisis de pérdidas con IA (101). Recuentos y estado: ningún texto de clientes.';

CREATE INDEX IF NOT EXISTS loss_analysis_runs_recent
  ON public.loss_analysis_runs (account_id, created_at DESC);
-- Uno en marcha por empresa.
CREATE UNIQUE INDEX IF NOT EXISTS loss_analysis_runs_one_active
  ON public.loss_analysis_runs (account_id) WHERE status IN ('queued', 'running');
-- Una semana se analiza sola una vez.
CREATE UNIQUE INDEX IF NOT EXISTS loss_analysis_runs_one_weekly
  ON public.loss_analysis_runs (account_id, period_from, period_to) WHERE origin = 'weekly';

ALTER TABLE public.loss_analysis_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.loss_analysis_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.loss_analysis_runs TO service_role;

-- ------------------------------------------------------------
-- 3. Lo concluido de cada chat
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.loss_analysis_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.loss_analysis_runs(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  -- Orden en que se leen.
  seq integer NOT NULL,
  deal_id uuid REFERENCES public.deals(id) ON DELETE SET NULL,
  -- La cita es del chat: se va con él.
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  window_start timestamptz NOT NULL,
  window_end timestamptz NOT NULL,
  -- Motivo marcado al cerrar. Sin clave foránea, como en `deals`.
  reason_id uuid,
  tokens_estimated integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed', 'skipped')),
  attempts integer NOT NULL DEFAULT 0,
  error_code text CHECK (error_code ~ '^[a-z_]{1,40}$'),
  category text CHECK (category IN ('price', 'payment', 'shipping', 'stock', 'product_fit', 'competitor',
    'trust', 'timing', 'slow_response', 'no_reply', 'service', 'not_a_lead', 'other', 'unclear')),
  secondary text CHECK (secondary IN ('price', 'payment', 'shipping', 'stock', 'product_fit', 'competitor',
    'trust', 'timing', 'slow_response', 'no_reply', 'service', 'not_a_lead', 'other')),
  label text CHECK (char_length(label) <= 80),
  quote text CHECK (char_length(quote) <= 200),
  agrees text CHECK (agrees IN ('yes', 'no', 'unknown')),
  confidence text CHECK (confidence IN ('high', 'medium', 'low')),
  tokens_used integer NOT NULL DEFAULT 0,
  finished_at timestamptz,
  CONSTRAINT loss_analysis_items_chat UNIQUE (run_id, conversation_id),
  CONSTRAINT loss_analysis_items_seq UNIQUE (run_id, seq)
);
COMMENT ON TABLE public.loss_analysis_items IS
  'Un chat leído en un análisis de pérdidas (101): categoría y cita corta. Nunca el chat.';

CREATE INDEX IF NOT EXISTS loss_analysis_items_conversation ON public.loss_analysis_items (conversation_id);
CREATE INDEX IF NOT EXISTS loss_analysis_items_deal ON public.loss_analysis_items (deal_id);
CREATE INDEX IF NOT EXISTS loss_analysis_items_account ON public.loss_analysis_items (account_id);

ALTER TABLE public.loss_analysis_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.loss_analysis_items FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.loss_analysis_items TO service_role;

-- ------------------------------------------------------------
-- 4. La muestra de un periodo
-- ------------------------------------------------------------

-- Qué chats se leerían y cuánto costaría. No escribe nada: sirve para enseñar
-- la estimación y para empezar. Para un mismo periodo da siempre lo mismo.
-- `wanted`: chats de la muestra antes de aplicar el tope de tokens.
CREATE OR REPLACE FUNCTION public.loss_analysis_plan(
  p_account uuid, p_from date, p_to date, p_pipeline uuid, p_sample integer, p_budget integer
) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH scope AS MATERIALIZED (
    SELECT p_from::timestamp AT TIME ZONE a.timezone AS cur_start,
      (p_to + 1)::timestamp AT TIME ZONE a.timezone AS cur_end
    FROM public.accounts a WHERE a.id = p_account
  ), lost AS MATERIALIZED (
    SELECT f.deal_id, f.conversation_id, f.reason_key, f.closed_at, f.entry_at
    FROM scope s CROSS JOIN LATERAL
      public.loss_report_facts(p_account, s.cur_start, s.cur_end, p_pipeline, NULL, false) f
    WHERE f.status = 'lost'
  ), chats AS (
    -- Un chat, una vez: su pérdida más reciente del periodo.
    SELECT DISTINCT ON (l.conversation_id) l.*
    FROM lost l
    WHERE l.conversation_id IS NOT NULL AND l.entry_at IS NOT NULL
    ORDER BY l.conversation_id, l.closed_at DESC, l.deal_id
  ), sized AS (
    SELECT c.*, w.messages, w.from_customer, w.chars
    FROM chats c CROSS JOIN LATERAL (
      SELECT count(*) AS messages,
        count(*) FILTER (WHERE m.sender_type = 'customer') AS from_customer,
        coalesce(sum(least(char_length(coalesce(m.content_text, '')), 2000) + 40), 0) AS chars
      FROM public.messages m
      WHERE m.conversation_id = c.conversation_id
        AND m.created_at >= c.entry_at AND m.created_at <= c.closed_at + interval '48 hours'
    ) w
  ), eligible AS (
    SELECT s.*,
      row_number() OVER (PARTITION BY s.reason_key ORDER BY md5(s.deal_id::text), s.deal_id) AS turn,
      count(*) OVER (PARTITION BY s.reason_key) AS stratum,
      count(*) OVER () AS total
    FROM sized s
    WHERE s.from_customer >= 1 AND s.messages >= 3
  ), ordered AS (
    -- Primero el cupo de cada motivo (en proporción, mínimo uno); después, el resto.
    SELECT e.*, row_number() OVER (ORDER BY
      (e.turn > greatest(1, floor(p_sample::numeric * e.stratum / e.total))),
      e.turn, md5(e.deal_id::text), e.deal_id)::integer AS seq
    FROM eligible e
  ), costed AS (
    SELECT o.*, (ceil(least(o.chars, 16000) / 3.0) + 900)::integer AS tokens
    FROM ordered o
    WHERE o.seq <= least(greatest(coalesce(p_sample, 60), 1), 200)
  ), budgeted AS (
    SELECT c.*, sum(c.tokens) OVER (ORDER BY c.seq) AS running FROM costed c
  )
  SELECT jsonb_build_object(
    'lost', (SELECT count(*) FROM lost),
    'eligible', (SELECT count(*) FROM eligible),
    'wanted', (SELECT count(*) FROM costed),
    'tokens', coalesce((SELECT sum(b.tokens) FROM budgeted b WHERE b.running <= p_budget), 0),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'seq', b.seq, 'deal_id', b.deal_id, 'conversation_id', b.conversation_id,
        'reason_id', nullif(b.reason_key, 'none'),
        'window_start', b.entry_at, 'window_end', b.closed_at + interval '48 hours',
        'tokens', b.tokens) ORDER BY b.seq)
      FROM budgeted b WHERE b.running <= p_budget), '[]'::jsonb)
  ) FROM scope;
$$;

-- ------------------------------------------------------------
-- 5. Empezar un análisis
-- ------------------------------------------------------------

-- Todo o nada. Repetir `p_request` devuelve el mismo análisis. Errores:
-- invalid_request, invalid_period, disabled, pipeline_not_found,
-- already_running (trae run_id), already_done (semanal repetido),
-- too_many_runs, nothing_to_read (trae lost y eligible).
CREATE OR REPLACE FUNCTION public.start_loss_analysis(
  p_account uuid, p_actor uuid, p_request uuid, p_from date, p_to date,
  p_pipeline uuid DEFAULT NULL, p_origin text DEFAULT 'manual'
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_settings public.loss_analysis_settings;
  v_run uuid;
  v_plan jsonb;
BEGIN
  IF p_account IS NULL OR p_request IS NULL OR p_from IS NULL OR p_to IS NULL
    OR p_origin IS NULL OR p_origin NOT IN ('manual', 'weekly')
  THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_request');
  END IF;
  IF p_to < p_from OR p_to - p_from > 91 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_period');
  END IF;

  -- Un arranque a la vez por empresa.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('loss_analysis:' || p_account::text, 0));

  SELECT r.id INTO v_run FROM public.loss_analysis_runs r
    WHERE r.account_id = p_account AND r.request_id = p_request;
  IF v_run IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'replayed', true, 'run_id', v_run);
  END IF;

  SELECT * INTO v_settings FROM public.loss_analysis_settings s WHERE s.account_id = p_account;
  IF v_settings.account_id IS NULL OR NOT v_settings.enabled
    OR (p_origin = 'weekly' AND NOT v_settings.weekly_enabled)
  THEN
    RETURN jsonb_build_object('ok', false, 'error', 'disabled');
  END IF;
  IF p_pipeline IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.pipelines pl WHERE pl.id = p_pipeline AND pl.account_id = p_account
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'pipeline_not_found');
  END IF;

  -- Uno que lleva 15 minutos sin avanzar se da por interrumpido.
  WITH stale AS (
    UPDATE public.loss_analysis_runs r
      SET status = 'failed', stop_reason = 'interrupted', finished_at = now()
      WHERE r.account_id = p_account AND r.status IN ('queued', 'running')
        AND coalesce(r.heartbeat_at, r.created_at) < now() - interval '15 minutes'
      RETURNING r.id
  )
  UPDATE public.loss_analysis_items i
    SET status = 'skipped', error_code = 'interrupted', finished_at = now()
    FROM stale WHERE i.run_id = stale.id AND i.status = 'pending';

  SELECT r.id INTO v_run FROM public.loss_analysis_runs r
    WHERE r.account_id = p_account AND r.status IN ('queued', 'running') LIMIT 1;
  IF v_run IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_running', 'run_id', v_run);
  END IF;

  IF p_origin = 'weekly' AND EXISTS (
    SELECT 1 FROM public.loss_analysis_runs r
    WHERE r.account_id = p_account AND r.origin = 'weekly' AND r.period_from = p_from AND r.period_to = p_to
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_done');
  END IF;
  IF p_origin = 'manual' AND (
    SELECT count(*) FROM public.loss_analysis_runs r
    WHERE r.account_id = p_account AND r.origin = 'manual' AND r.created_at > now() - interval '24 hours'
  ) >= 5 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'too_many_runs');
  END IF;

  v_plan := public.loss_analysis_plan(p_account, p_from, p_to, p_pipeline, v_settings.sample_size, v_settings.token_budget);
  IF v_plan IS NULL OR jsonb_array_length(v_plan -> 'items') = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'nothing_to_read',
      'lost', coalesce((v_plan ->> 'lost')::integer, 0), 'eligible', coalesce((v_plan ->> 'eligible')::integer, 0));
  END IF;

  -- Conservación: 400 días, y como mucho 30 análisis por empresa.
  DELETE FROM public.loss_analysis_runs r WHERE r.created_at < now() - interval '400 days';
  DELETE FROM public.loss_analysis_runs r WHERE r.id IN (
    SELECT o.id FROM public.loss_analysis_runs o WHERE o.account_id = p_account
    ORDER BY o.created_at DESC, o.id OFFSET 29);

  INSERT INTO public.loss_analysis_runs (account_id, request_id, origin, requested_by, period_from, period_to,
    pipeline_id, lost_total, eligible_total, sample_total, tokens_estimated, token_budget)
  VALUES (p_account, p_request, p_origin, p_actor, p_from, p_to, p_pipeline,
    (v_plan ->> 'lost')::integer, (v_plan ->> 'eligible')::integer, jsonb_array_length(v_plan -> 'items'),
    (v_plan ->> 'tokens')::integer, v_settings.token_budget)
  RETURNING id INTO v_run;

  INSERT INTO public.loss_analysis_items (run_id, account_id, seq, deal_id, conversation_id, reason_id,
    window_start, window_end, tokens_estimated)
  SELECT v_run, p_account, x.seq, x.deal_id, x.conversation_id, x.reason_id, x.window_start, x.window_end, x.tokens
  FROM jsonb_to_recordset(v_plan -> 'items') AS x(seq integer, deal_id uuid, conversation_id uuid,
    reason_id uuid, window_start timestamptz, window_end timestamptz, tokens integer);

  RETURN jsonb_build_object('ok', true, 'replayed', false, 'run_id', v_run);
END;
$$;

-- ------------------------------------------------------------
-- 6. Leer un análisis
-- ------------------------------------------------------------

-- El análisis, cómo va y lo concluido de cada chat ya leído. Una conclusión de
-- confianza baja cuenta como «no queda claro». Nulo si no es de la empresa.
CREATE OR REPLACE FUNCTION public.loss_analysis_result(p_account uuid, p_run uuid, p_with_chat boolean DEFAULT false)
RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'run', jsonb_build_object(
      'id', r.id, 'origin', r.origin, 'status', r.status, 'stop_reason', r.stop_reason,
      'period_from', r.period_from, 'period_to', r.period_to, 'pipeline_id', r.pipeline_id,
      'lost_total', r.lost_total, 'eligible_total', r.eligible_total, 'sample_total', r.sample_total,
      'tokens_estimated', r.tokens_estimated, 'token_budget', r.token_budget,
      'provider', r.provider, 'model', r.model,
      'created_at', r.created_at, 'started_at', r.started_at, 'finished_at', r.finished_at),
    'progress', (SELECT jsonb_build_object(
        'pending', count(*) FILTER (WHERE i.status = 'pending'),
        'done', count(*) FILTER (WHERE i.status = 'done'),
        'failed', count(*) FILTER (WHERE i.status = 'failed'),
        'skipped', count(*) FILTER (WHERE i.status = 'skipped'),
        'tokens_used', coalesce(sum(i.tokens_used), 0))
      FROM public.loss_analysis_items i WHERE i.run_id = r.id),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'seq', i.seq, 'deal_id', i.deal_id, 'title', d.title,
        'category', CASE WHEN i.confidence = 'low' THEN 'unclear' ELSE i.category END,
        'secondary', i.secondary, 'label', i.label, 'quote', i.quote,
        'agrees', i.agrees, 'confidence', i.confidence,
        'reason_id', i.reason_id,
        'reason', (SELECT x.label FROM public.deal_loss_reasons x WHERE x.id = i.reason_id AND x.account_id = p_account),
        'conversation_id', CASE WHEN p_with_chat THEN i.conversation_id END) ORDER BY i.seq)
      FROM public.loss_analysis_items i
      LEFT JOIN public.deals d ON d.id = i.deal_id AND d.account_id = p_account
      WHERE i.run_id = r.id AND i.status = 'done'), '[]'::jsonb)
  )
  FROM public.loss_analysis_runs r WHERE r.id = p_run AND r.account_id = p_account;
$$;

-- ------------------------------------------------------------
-- 7. Consumo: un modo más
-- ------------------------------------------------------------

-- ATENCIÓN al escribir este archivo: la lista debe ser la vigente más
-- ’loss_analysis’. Si otra migración ya añadió un modo (por ejemplo
-- ’lead_score’), consérvalo aquí.
ALTER TABLE public.ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE public.ai_usage_log ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'summary', 'loss_analysis')) NOT VALID;
ALTER TABLE public.ai_usage_log VALIDATE CONSTRAINT ai_usage_log_mode_check;

-- ------------------------------------------------------------
-- 8. Permisos: solo el servidor
-- ------------------------------------------------------------

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'loss_analysis_plan(uuid, date, date, uuid, integer, integer)',
    'start_loss_analysis(uuid, uuid, uuid, date, date, uuid, text)',
    'loss_analysis_result(uuid, uuid, boolean)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END;
$$;

INSERT INTO public.schema_release (version, bundle)
VALUES ('101', 'supabase/migrations/101_loss_analysis.sql')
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
  ('101', 'docs/deploy/loss-analysis.sql')
ON CONFLICT (version) DO NOTHING;
