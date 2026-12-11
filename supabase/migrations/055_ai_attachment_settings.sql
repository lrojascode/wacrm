-- Account-level controls for the assistant's context, attachment reading and summaries.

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
