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
