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

-- Convert the account's wall time to an instant for each local day.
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
