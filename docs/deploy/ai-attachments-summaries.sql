-- ============================================================
-- CRM — AI attachments and conversation summaries
-- Migrations 055 through 058, in order.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/ai-attachments-summaries.sql 055 056 057 058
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
-- ##  055_ai_attachment_settings.sql
-- ############################################################

-- Account-level controls for the assistant’s context, attachment reading and summaries.

ALTER TABLE public.ai_configs
  DROP CONSTRAINT IF EXISTS ai_configs_auto_reply_max_per_conversation_check;

ALTER TABLE public.ai_configs
  ADD CONSTRAINT ai_configs_auto_reply_max_per_conversation_check
    CHECK (auto_reply_max_per_conversation BETWEEN 1 AND 50),
  ADD COLUMN IF NOT EXISTS context_messages integer NOT NULL DEFAULT 20
    CHECK (context_messages BETWEEN 1 AND 200),
  ADD COLUMN IF NOT EXISTS reply_read_images boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS reply_read_pdfs boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS summary_read_images boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS summary_read_pdfs boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS summary_on_close boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS summary_daily_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS summary_daily_time time without time zone NOT NULL DEFAULT '00:00'
    CHECK (summary_daily_time < '24:00' AND EXTRACT(SECOND FROM summary_daily_time) = 0),
  ADD COLUMN IF NOT EXISTS summary_time_zone text NOT NULL DEFAULT 'UTC'
    CHECK (summary_time_zone ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)*$');

-- ############################################################
-- ##  056_ai_conversation_summaries.sql
-- ############################################################

-- Protected summary notes, meaningful message revisions, and durable work claims.

CREATE TABLE IF NOT EXISTS public.ai_conversation_summaries (
  conversation_id uuid PRIMARY KEY REFERENCES public.conversations(id) ON DELETE CASCADE,
  note_text text NOT NULL CHECK (length(btrim(note_text)) > 0),
  unreadable_attachments text[] NOT NULL DEFAULT '{}',
  source_version bigint NOT NULL,
  source_fingerprint text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ai_conversation_summaries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_conversation_summaries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.ai_conversation_summaries TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ai_conversation_summaries TO service_role;
DROP POLICY IF EXISTS ai_conversation_summaries_select ON public.ai_conversation_summaries;
CREATE POLICY ai_conversation_summaries_select ON public.ai_conversation_summaries
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = conversation_id AND public.is_account_member(c.account_id)
    )
  );

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
    AND NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
        AND tablename = 'ai_conversation_summaries'
    ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.ai_conversation_summaries;
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.ai_summary_content_versions (
  conversation_id uuid PRIMARY KEY REFERENCES public.conversations(id) ON DELETE CASCADE,
  version bigint NOT NULL DEFAULT 1
);

ALTER TABLE public.ai_summary_content_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_summary_content_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ai_summary_content_versions TO service_role;

CREATE OR REPLACE FUNCTION public.bump_ai_summary_content_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  previous_id uuid;
  current_id uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND
     (OLD.conversation_id, OLD.sender_type, OLD.content_type, OLD.content_text,
      OLD.media_url, OLD.template_name, OLD.interactive_payload, OLD.created_at)
     IS NOT DISTINCT FROM
     (NEW.conversation_id, NEW.sender_type, NEW.content_type, NEW.content_text,
      NEW.media_url, NEW.template_name, NEW.interactive_payload, NEW.created_at)
  THEN
    RETURN NULL;
  END IF;

  IF TG_OP <> 'INSERT' THEN
    previous_id := OLD.conversation_id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    current_id := NEW.conversation_id;
  END IF;

  -- Skip the deleted parent during a cascade and take locks in a stable order
  -- when messages move between conversations during a merge.
  INSERT INTO public.ai_summary_content_versions AS revisions (conversation_id)
  SELECT c.id
  FROM public.conversations c
  WHERE c.id = ANY (ARRAY[previous_id, current_id])
  ORDER BY c.id
  ON CONFLICT (conversation_id) DO UPDATE SET version = revisions.version + 1;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.bump_ai_summary_content_version() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS bump_ai_summary_content_version ON public.messages;
CREATE TRIGGER bump_ai_summary_content_version
  AFTER INSERT OR DELETE OR UPDATE OF conversation_id, sender_type, content_type,
    content_text, media_url, template_name, interactive_payload, created_at ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.bump_ai_summary_content_version();

INSERT INTO public.ai_summary_content_versions (conversation_id)
SELECT DISTINCT conversation_id FROM public.messages
ON CONFLICT (conversation_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.ai_summary_jobs (
  conversation_id uuid PRIMARY KEY REFERENCES public.conversations(id) ON DELETE CASCADE,
  request_version bigint NOT NULL DEFAULT 1,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  attempts integer NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_ai_summary_jobs_available
  ON public.ai_summary_jobs (available_at, conversation_id);

ALTER TABLE public.ai_summary_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_summary_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ai_summary_jobs TO service_role;

CREATE OR REPLACE FUNCTION public.enqueue_ai_summary_job(target_conversation_id uuid)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  INSERT INTO public.ai_summary_jobs AS jobs (conversation_id)
  SELECT v.conversation_id
  FROM public.ai_summary_content_versions v
  LEFT JOIN public.ai_conversation_summaries s USING (conversation_id)
  WHERE v.conversation_id = target_conversation_id
    AND s.source_version IS DISTINCT FROM v.version
  ON CONFLICT (conversation_id) DO UPDATE
  SET request_version = jobs.request_version + 1,
      available_at = least(jobs.available_at, now());
$$;

CREATE OR REPLACE FUNCTION public.claim_ai_summary_job()
RETURNS TABLE (
  conversation_id uuid,
  request_version bigint,
  lease_token uuid,
  attempts integer
)
LANGUAGE sql
SET search_path = ''
AS $$
  WITH due AS (
    SELECT j.conversation_id
    FROM public.ai_summary_jobs j
    WHERE j.available_at <= now() AND (j.lease_until IS NULL OR j.lease_until <= now())
    ORDER BY j.available_at, j.conversation_id
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.ai_summary_jobs j
  SET lease_token = gen_random_uuid(),
      lease_until = now() + interval '5 minutes',
      attempts = j.attempts + 1
  FROM due
  WHERE j.conversation_id = due.conversation_id
  RETURNING j.conversation_id, j.request_version, j.lease_token, j.attempts;
$$;

CREATE OR REPLACE FUNCTION public.renew_ai_summary_job(target_conversation_id uuid, token uuid)
RETURNS boolean
LANGUAGE sql
SET search_path = ''
AS $$
  WITH renewed AS (
    UPDATE public.ai_summary_jobs
    SET lease_until = now() + interval '5 minutes'
    WHERE conversation_id = target_conversation_id AND lease_token = token AND lease_until > now()
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM renewed);
$$;

CREATE OR REPLACE FUNCTION public.finish_ai_summary_job(
  target_conversation_id uuid,
  token uuid,
  claimed_request_version bigint,
  summarized_version bigint DEFAULT NULL,
  fingerprint text DEFAULT NULL,
  summary_text text DEFAULT NULL,
  skipped_attachments text[] DEFAULT '{}'
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  current_request_version bigint;
BEGIN
  SELECT j.request_version INTO current_request_version
  FROM public.ai_summary_jobs j
  WHERE j.conversation_id = target_conversation_id
    AND j.lease_token = token AND j.lease_until > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF summary_text IS NOT NULL THEN
    INSERT INTO public.ai_conversation_summaries AS notes (
      conversation_id, note_text, unreadable_attachments, source_version, source_fingerprint
    ) VALUES (
      target_conversation_id, summary_text, skipped_attachments, summarized_version, fingerprint
    )
    ON CONFLICT (conversation_id) DO UPDATE
    SET note_text = excluded.note_text,
        unreadable_attachments = excluded.unreadable_attachments,
        source_version = excluded.source_version,
        source_fingerprint = excluded.source_fingerprint,
        updated_at = now()
    WHERE notes.source_version < excluded.source_version;
  ELSIF summarized_version IS NOT NULL THEN
    -- A change that was reverted still increments the revision. Record that
    -- revision without changing the note or its last summary timestamp.
    UPDATE public.ai_conversation_summaries
    SET source_version = summarized_version
    WHERE conversation_id = target_conversation_id
      AND source_version < summarized_version
      AND source_fingerprint = fingerprint;
  END IF;

  IF current_request_version = claimed_request_version THEN
    DELETE FROM public.ai_summary_jobs WHERE conversation_id = target_conversation_id;
  ELSE
    UPDATE public.ai_summary_jobs
    SET lease_token = NULL, lease_until = NULL, attempts = 0, available_at = now()
    WHERE conversation_id = target_conversation_id;
  END IF;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.retry_ai_summary_job(
  target_conversation_id uuid, token uuid, retry_after_seconds integer
)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  UPDATE public.ai_summary_jobs
  SET lease_token = NULL,
      lease_until = NULL,
      available_at = now() + make_interval(secs => greatest(1, least(retry_after_seconds, 3600)))
  WHERE conversation_id = target_conversation_id AND lease_token = token AND lease_until > now();
$$;

REVOKE ALL ON FUNCTION public.enqueue_ai_summary_job(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_ai_summary_job() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.renew_ai_summary_job(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_ai_summary_job(uuid, uuid, bigint, bigint, text, text, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.retry_ai_summary_job(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_ai_summary_job(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_ai_summary_job() TO service_role;
GRANT EXECUTE ON FUNCTION public.renew_ai_summary_job(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_ai_summary_job(uuid, uuid, bigint, bigint, text, text, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.retry_ai_summary_job(uuid, uuid, integer) TO service_role;

CREATE INDEX IF NOT EXISTS idx_messages_summary_conversation
  ON public.messages (conversation_id, id);

ALTER TABLE public.ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE public.ai_usage_log ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'summary'));

NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  057_ai_summary_triggers.sql
-- ############################################################

-- A local daily deadline and a restartable keyset scan per opted-in account.
CREATE TABLE IF NOT EXISTS public.ai_summary_daily_state (
  account_id uuid PRIMARY KEY REFERENCES public.ai_configs(account_id) ON DELETE CASCADE,
  next_run_at timestamptz NOT NULL,
  scan_active boolean NOT NULL DEFAULT false,
  scan_after uuid,
  last_batch_at timestamptz
);

ALTER TABLE public.ai_summary_daily_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_summary_daily_state FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ai_summary_daily_state TO service_role;

CREATE INDEX IF NOT EXISTS idx_conversations_ai_summary_scan
  ON public.conversations (account_id, id);

-- Convert the account’s wall time to an instant for each local day.
-- On a DST change PostgreSQL resolves a nonexistent or repeated wall time;
-- the scan still starts once and moves to the next local day.
CREATE OR REPLACE FUNCTION public.next_ai_summary_deadline(
  after_time timestamptz, daily_time time without time zone, time_zone text
)
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH current_day AS (
    SELECT (after_time AT TIME ZONE time_zone)::date AS local_day
  )
  SELECT CASE
    WHEN (local_day + daily_time) AT TIME ZONE time_zone > after_time
      THEN (local_day + daily_time) AT TIME ZONE time_zone
    ELSE (local_day + 1 + daily_time) AT TIME ZONE time_zone
  END
  FROM current_day;
$$;

REVOKE ALL ON FUNCTION public.next_ai_summary_deadline(timestamptz, time, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_ai_summary_deadline(timestamptz, time, text) TO service_role;

CREATE OR REPLACE FUNCTION public.sync_ai_summary_daily_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND (OLD.is_active, OLD.summary_daily_enabled, OLD.summary_daily_time, OLD.summary_time_zone)
      IS NOT DISTINCT FROM
      (NEW.is_active, NEW.summary_daily_enabled, NEW.summary_daily_time, NEW.summary_time_zone)
  THEN
    RETURN NULL;
  END IF;

  IF NEW.is_active AND NEW.summary_daily_enabled THEN
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_timezone_names WHERE name = NEW.summary_time_zone) THEN
      RAISE EXCEPTION 'Invalid daily summary time zone: %', NEW.summary_time_zone USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.ai_summary_daily_state (account_id, next_run_at)
    VALUES (
      NEW.account_id,
      public.next_ai_summary_deadline(now(), NEW.summary_daily_time, NEW.summary_time_zone)
    )
    ON CONFLICT (account_id) DO UPDATE
    SET next_run_at = excluded.next_run_at,
        scan_active = false,
        scan_after = NULL,
        last_batch_at = NULL;
  ELSE
    DELETE FROM public.ai_summary_daily_state WHERE account_id = NEW.account_id;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_ai_summary_daily_state() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sync_ai_summary_daily_state ON public.ai_configs;
CREATE TRIGGER sync_ai_summary_daily_state
  AFTER INSERT OR UPDATE OF is_active, summary_daily_enabled, summary_daily_time, summary_time_zone
  ON public.ai_configs
  FOR EACH ROW EXECUTE FUNCTION public.sync_ai_summary_daily_state();

INSERT INTO public.ai_summary_daily_state (account_id, next_run_at)
SELECT c.account_id, public.next_ai_summary_deadline(now(), c.summary_daily_time, c.summary_time_zone)
FROM public.ai_configs c
JOIN pg_catalog.pg_timezone_names tz ON tz.name = c.summary_time_zone
WHERE c.is_active AND c.summary_daily_enabled
ON CONFLICT (account_id) DO NOTHING;

-- Manual and automated closes update the same row. Queue the work in that
-- transaction so a restart cannot lose an accepted transition to closed.
CREATE OR REPLACE FUNCTION public.enqueue_ai_summary_on_close()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT FROM public.ai_configs
    WHERE account_id = NEW.account_id AND is_active AND summary_on_close
  ) THEN
    PERFORM public.enqueue_ai_summary_job(NEW.id);
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_ai_summary_on_close() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enqueue_ai_summary_on_close ON public.conversations;
CREATE TRIGGER enqueue_ai_summary_on_close
  AFTER UPDATE OF status ON public.conversations
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'closed')
  EXECUTE FUNCTION public.enqueue_ai_summary_on_close();

CREATE OR REPLACE FUNCTION public.enqueue_due_ai_summary_jobs(
  tick_at timestamptz DEFAULT now(), batch_size integer DEFAULT 200
)
RETURNS TABLE (scanned integer, queued integer)
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  daily_state public.ai_summary_daily_state%ROWTYPE;
  daily_time time without time zone;
  time_zone text;
  page_limit integer := greatest(1, least(coalesce(batch_size, 200), 500));
  last_id uuid;
BEGIN
  SELECT s.* INTO daily_state
  FROM public.ai_summary_daily_state s
  WHERE s.scan_active OR s.next_run_at <= tick_at
  ORDER BY s.last_batch_at NULLS FIRST, s.next_run_at, s.account_id
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT c.summary_daily_time, c.summary_time_zone INTO daily_time, time_zone
  FROM public.ai_configs c
  WHERE c.account_id = daily_state.account_id AND c.is_active AND c.summary_daily_enabled;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- The current revision is already backfilled for historical chats. The
  -- same filter also keeps future scans limited to missing or changed notes.
  WITH batch AS MATERIALIZED (
    SELECT c.id
    FROM public.conversations c
    JOIN public.ai_summary_content_versions v ON v.conversation_id = c.id
    LEFT JOIN public.ai_conversation_summaries note ON note.conversation_id = c.id
    WHERE c.account_id = daily_state.account_id
      AND (daily_state.scan_after IS NULL OR c.id > daily_state.scan_after)
      AND note.source_version IS DISTINCT FROM v.version
    ORDER BY c.id
    LIMIT page_limit
  ), accepted AS (
    INSERT INTO public.ai_summary_jobs AS jobs (conversation_id)
    SELECT id FROM batch ORDER BY id
    ON CONFLICT (conversation_id) DO UPDATE
    SET request_version = jobs.request_version + 1
    RETURNING conversation_id
  )
  SELECT
    (SELECT count(*)::integer FROM batch),
    (SELECT count(*)::integer FROM accepted),
    (SELECT id FROM batch ORDER BY id DESC LIMIT 1)
  INTO scanned, queued, last_id;

  -- A skipped tick still runs its overdue scan. Coalesce missed days into
  -- the current snapshot and advance the next deadline in account time.
  UPDATE public.ai_summary_daily_state
  SET next_run_at = CASE WHEN daily_state.scan_active THEN daily_state.next_run_at
      ELSE public.next_ai_summary_deadline(tick_at, daily_time, time_zone) END,
      scan_active = scanned = page_limit,
      scan_after = CASE WHEN scanned = page_limit THEN last_id ELSE NULL END,
      last_batch_at = clock_timestamp()
  WHERE account_id = daily_state.account_id;

  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_due_ai_summary_jobs(timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_due_ai_summary_jobs(timestamptz, integer) TO service_role;

NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  058_whatsapp_media_message_lookup.sql
-- ############################################################

-- The cookie-authenticated media route resolves an opaque WhatsApp ID to
-- its inbox message before using the account’s shared Meta credentials.
CREATE INDEX IF NOT EXISTS idx_messages_whatsapp_media_url
  ON public.messages (media_url)
  WHERE media_url LIKE '/api/whatsapp/media/%';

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
  ('055', 'docs/deploy/ai-attachments-summaries.sql'),
  ('056', 'docs/deploy/ai-attachments-summaries.sql'),
  ('057', 'docs/deploy/ai-attachments-summaries.sql'),
  ('058', 'docs/deploy/ai-attachments-summaries.sql')
ON CONFLICT (version) DO NOTHING;
