-- ============================================================
-- CRM — full install (fresh deployment, all migrations)
-- Migrations 001 through 109, in order.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/full-install.sql 001 002 003 004 005 006 007 008 009 010 011 012 013 014 015 016 017 018 019 020 021 022 023 024 025 026 027 028 029 030 031 032 033 034 035 036 037 038 039 040 041 042 043 044 045 046 047 048 049 050 051 052 053 054 055 056 057 058 059 060 061 062 063 064 065 066 067 068 069 070 071 072 073 074 075 076 077 078 079 080 081 082 083 084 085 086 087 088 089 090 091 092 093 094 095 096 097 098 099 100 101 102 103 104 105 106 107 108 109
--
-- HOW TO APPLY
--   1. Supabase Cloud -> SQL Editor -> New query, on an EMPTY project.
--   2. Paste this whole file and run it ONCE.
--   3. THEN deploy the app code.
--
-- Not re-runnable: it stops at the first check if the CRM is already
-- there. On a database with data use the per-release bundles instead.
--
-- It runs as several transactions: 054 and most migrations from 070 on carry
-- their own BEGIN/COMMIT, and there is one more COMMIT after 060, because
-- Postgres will not use a new enum value in the transaction that adds it. Warnings about COMMIT are
-- expected and harmless. If it fails halfway, start again from an empty
-- project.
--
-- One statement is not purely additive: 037 drops the 4-argument
-- filter_contacts_by_tags so it can be recreated with a 5th, defaulted
-- parameter. That is safe during the window before the redeploy,
-- because the app calls this function with *named* parameters and the
-- new p_source defaults to NULL — the old 4-argument calls still
-- resolve.
-- ============================================================

-- ############################################################
-- ##  COMPROBACION PREVIA (no cambia nada)
-- ############################################################
-- Reejecutar este archivo sobre una base en uso NO es inocuo: la 054
-- confirma su propia transaccion, asi que las funciones y politicas
-- viejas de la 001 a la 054 quedarian puestas encima de las nuevas.
DO $guard$
BEGIN
  IF to_regclass('public.accounts') IS NOT NULL THEN
    RAISE EXCEPTION 'Esta base ya tiene el CRM instalado: usa los bundles de cada entrega, no full-install.sql';
  END IF;
END
$guard$;
-- ############################################################
-- ##  PERMISOS POR DEFECTO DE LA API
-- ############################################################
-- De la 001 a la 058, las migraciones dan por hecho que una tabla nueva
-- de public nace accesible para anon, authenticated y service_role, y
-- despues cierran lo que toca. Supabase ha retirado ese permiso por
-- defecto en los proyectos nuevos. Sin el, ni el servidor podria leer las
-- tablas. Se abre mientras corre este script y, al final, se deja como
-- estaba. Desde la 059 cada migracion concede lo suyo.
DO $grants$
DECLARE r text; closed text := '';
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_default_acl d, aclexplode(d.defaclacl) a
      WHERE d.defaclrole = current_user::regrole AND d.defaclnamespace = 'public'::regnamespace
        AND d.defaclobjtype = 'r' AND a.grantee = r::regrole AND a.privilege_type = 'SELECT'
    ) THEN
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', r);
      closed := closed || ',' || r;
    END IF;
  END LOOP;
  PERFORM set_config('wacrm.closed_default_grants', ltrim(closed, ','), false);
END
$grants$;

-- ############################################################
-- ##  001_initial_schema.sql
-- ############################################################

-- ============================================================
-- Idempotent migration — safe to run multiple times.
-- Uses IF NOT EXISTS for tables/indexes and DROP IF EXISTS
-- for policies/triggers (Postgres has no CREATE POLICY IF NOT EXISTS).
-- ============================================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================================
-- PROFILES
-- ============================================================
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  avatar_url TEXT,
  role TEXT DEFAULT 'user',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id)
);

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can view own profile" ON profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON profiles;
CREATE POLICY "Users can view own profile" ON profiles FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users can update own profile" ON profiles FOR UPDATE USING (auth.uid() = user_id);
CREATE POLICY "Users can insert own profile" ON profiles FOR INSERT WITH CHECK (auth.uid() = user_id);

-- ============================================================
-- CONTACTS
-- ============================================================
CREATE TABLE IF NOT EXISTS contacts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  name TEXT,
  email TEXT,
  company TEXT,
  avatar_url TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contacts_user_id ON contacts(user_id);
CREATE INDEX IF NOT EXISTS idx_contacts_phone ON contacts(phone);

ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own contacts" ON contacts;
CREATE POLICY "Users can manage own contacts" ON contacts FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- TAGS
-- ============================================================
CREATE TABLE IF NOT EXISTS tags (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#3b82f6',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE tags ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own tags" ON tags;
CREATE POLICY "Users can manage own tags" ON tags FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- CONTACT_TAGS (many-to-many)
-- ============================================================
CREATE TABLE IF NOT EXISTS contact_tags (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  tag_id UUID NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(contact_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_contact_tags_contact ON contact_tags(contact_id);
CREATE INDEX IF NOT EXISTS idx_contact_tags_tag ON contact_tags(tag_id);

ALTER TABLE contact_tags ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage contact tags" ON contact_tags;
CREATE POLICY "Users can manage contact tags" ON contact_tags FOR ALL
  USING (EXISTS (SELECT 1 FROM contacts WHERE contacts.id = contact_tags.contact_id AND contacts.user_id = auth.uid()));

-- ============================================================
-- CUSTOM_FIELDS
-- ============================================================
CREATE TABLE IF NOT EXISTS custom_fields (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  field_name TEXT NOT NULL,
  field_type TEXT NOT NULL DEFAULT 'text',
  field_options JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE custom_fields ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own custom fields" ON custom_fields;
CREATE POLICY "Users can manage own custom fields" ON custom_fields FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- CONTACT_CUSTOM_VALUES
-- ============================================================
CREATE TABLE IF NOT EXISTS contact_custom_values (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  custom_field_id UUID NOT NULL REFERENCES custom_fields(id) ON DELETE CASCADE,
  value TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(contact_id, custom_field_id)
);

ALTER TABLE contact_custom_values ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage custom values" ON contact_custom_values;
CREATE POLICY "Users can manage custom values" ON contact_custom_values FOR ALL
  USING (EXISTS (SELECT 1 FROM contacts WHERE contacts.id = contact_custom_values.contact_id AND contacts.user_id = auth.uid()));

-- ============================================================
-- CONTACT_NOTES
-- ============================================================
CREATE TABLE IF NOT EXISTS contact_notes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  note_text TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE contact_notes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own notes" ON contact_notes;
CREATE POLICY "Users can manage own notes" ON contact_notes FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- CONVERSATIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS conversations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'closed')),
  assigned_agent_id UUID,
  last_message_text TEXT,
  last_message_at TIMESTAMPTZ,
  unread_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_user_id ON conversations(user_id);
CREATE INDEX IF NOT EXISTS idx_conversations_contact_id ON conversations(contact_id);

ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own conversations" ON conversations;
CREATE POLICY "Users can manage own conversations" ON conversations FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- MESSAGES
-- ============================================================
CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('customer', 'agent', 'bot')),
  sender_id UUID,
  content_type TEXT NOT NULL DEFAULT 'text' CHECK (content_type IN ('text', 'image', 'document', 'audio', 'video', 'location', 'template')),
  content_text TEXT,
  media_url TEXT,
  template_name TEXT,
  message_id TEXT,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sending', 'sent', 'delivered', 'read', 'failed')),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_messages_message_id ON messages(message_id);

ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can view own messages" ON messages;
DROP POLICY IF EXISTS "Service role can insert messages" ON messages;
CREATE POLICY "Users can view own messages" ON messages FOR ALL
  USING (EXISTS (SELECT 1 FROM conversations WHERE conversations.id = messages.conversation_id AND conversations.user_id = auth.uid()));
CREATE POLICY "Service role can insert messages" ON messages FOR INSERT WITH CHECK (true);

-- ============================================================
-- WHATSAPP_CONFIG
-- ============================================================
CREATE TABLE IF NOT EXISTS whatsapp_config (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  phone_number_id TEXT NOT NULL,
  waba_id TEXT,
  access_token TEXT NOT NULL,
  verify_token TEXT,
  status TEXT NOT NULL DEFAULT 'disconnected' CHECK (status IN ('connected', 'disconnected')),
  connected_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id)
);

ALTER TABLE whatsapp_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own config" ON whatsapp_config;
CREATE POLICY "Users can manage own config" ON whatsapp_config FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- MESSAGE_TEMPLATES
-- ============================================================
CREATE TABLE IF NOT EXISTS message_templates (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Marketing' CHECK (category IN ('Marketing', 'Utility', 'Authentication')),
  language TEXT DEFAULT 'en_US',
  header_type TEXT CHECK (header_type IN ('text', 'image', 'video', 'document')),
  header_content TEXT,
  body_text TEXT NOT NULL,
  footer_text TEXT,
  buttons JSONB,
  status TEXT DEFAULT 'Draft' CHECK (status IN ('Draft', 'Pending', 'Approved', 'Rejected')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE message_templates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own templates" ON message_templates;
CREATE POLICY "Users can manage own templates" ON message_templates FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- PIPELINES
-- ============================================================
CREATE TABLE IF NOT EXISTS pipelines (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE pipelines ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own pipelines" ON pipelines;
CREATE POLICY "Users can manage own pipelines" ON pipelines FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- PIPELINE_STAGES
-- ============================================================
CREATE TABLE IF NOT EXISTS pipeline_stages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  pipeline_id UUID NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#3b82f6',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pipeline_stages_pipeline ON pipeline_stages(pipeline_id);

ALTER TABLE pipeline_stages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage pipeline stages" ON pipeline_stages;
CREATE POLICY "Users can manage pipeline stages" ON pipeline_stages FOR ALL
  USING (EXISTS (SELECT 1 FROM pipelines WHERE pipelines.id = pipeline_stages.pipeline_id AND pipelines.user_id = auth.uid()));

-- ============================================================
-- DEALS
-- ============================================================
CREATE TABLE IF NOT EXISTS deals (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  pipeline_id UUID NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE,
  stage_id UUID NOT NULL REFERENCES pipeline_stages(id),
  contact_id UUID NOT NULL REFERENCES contacts(id),
  conversation_id UUID REFERENCES conversations(id),
  title TEXT NOT NULL,
  value NUMERIC(12,2) NOT NULL DEFAULT 0,
  currency TEXT DEFAULT 'USD',
  notes TEXT,
  expected_close_date DATE,
  status TEXT DEFAULT 'active',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_deals_pipeline ON deals(pipeline_id);
CREATE INDEX IF NOT EXISTS idx_deals_stage ON deals(stage_id);

ALTER TABLE deals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own deals" ON deals;
CREATE POLICY "Users can manage own deals" ON deals FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- BROADCASTS
-- ============================================================
CREATE TABLE IF NOT EXISTS broadcasts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  template_name TEXT NOT NULL,
  template_language TEXT NOT NULL DEFAULT 'en_US',
  template_variables JSONB,
  audience_filter JSONB,
  scheduled_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'failed')),
  total_recipients INTEGER DEFAULT 0,
  sent_count INTEGER DEFAULT 0,
  delivered_count INTEGER DEFAULT 0,
  read_count INTEGER DEFAULT 0,
  replied_count INTEGER DEFAULT 0,
  failed_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE broadcasts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own broadcasts" ON broadcasts;
CREATE POLICY "Users can manage own broadcasts" ON broadcasts FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- BROADCAST_RECIPIENTS
-- ============================================================
CREATE TABLE IF NOT EXISTS broadcast_recipients (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  broadcast_id UUID NOT NULL REFERENCES broadcasts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'delivered', 'read', 'replied', 'failed')),
  sent_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ,
  replied_at TIMESTAMPTZ,
  error_message TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_broadcast ON broadcast_recipients(broadcast_id);

ALTER TABLE broadcast_recipients ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage broadcast recipients" ON broadcast_recipients;
CREATE POLICY "Users can manage broadcast recipients" ON broadcast_recipients FOR ALL
  USING (EXISTS (SELECT 1 FROM broadcasts WHERE broadcasts.id = broadcast_recipients.broadcast_id AND broadcasts.user_id = auth.uid()));

-- ============================================================
-- UPDATED_AT TRIGGER FUNCTION
-- ============================================================
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply to tables with updated_at — drop existing triggers first to avoid conflicts
DROP TRIGGER IF EXISTS set_updated_at ON profiles;
DROP TRIGGER IF EXISTS set_updated_at ON contacts;
DROP TRIGGER IF EXISTS set_updated_at ON conversations;
DROP TRIGGER IF EXISTS set_updated_at ON whatsapp_config;
DROP TRIGGER IF EXISTS set_updated_at ON message_templates;
DROP TRIGGER IF EXISTS set_updated_at ON deals;
DROP TRIGGER IF EXISTS set_updated_at ON broadcasts;

CREATE TRIGGER set_updated_at BEFORE UPDATE ON profiles FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON contacts FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON conversations FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON whatsapp_config FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON message_templates FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON deals FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON broadcasts FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- AUTO-CREATE PROFILE ON USER SIGNUP
-- Uses SECURITY DEFINER with owner=postgres (bypasses RLS).
-- EXCEPTION block ensures signup still succeeds even if profile
-- insert fails — profile can be created later if needed.
-- ============================================================
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
DROP FUNCTION IF EXISTS public.handle_new_user();

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (user_id, full_name, email)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    NEW.email
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to create profile for user %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.handle_new_user() OWNER TO postgres;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ============================================================
-- ENABLE REALTIME for key tables (idempotent via DO block)
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE messages;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'conversations'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE conversations;
  END IF;
END $$;

-- ############################################################
-- ##  002_pipelines_enhancements.sql
-- ############################################################

-- ============================================================
-- Pipeline enhancements:
--   * deals.assigned_to — optional FK to profiles.id
--   * deals.status — CHECK constraint (’open’, ’won’, ’lost’)
--     (replaces the old default ’active’ with spec-compliant values)
--
-- Idempotent: safe to run multiple times.
-- ============================================================

-- Add assigned_to (nullable, FK to profiles)
ALTER TABLE deals
  ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_deals_assigned_to ON deals(assigned_to);

-- Normalize status values: any existing ’active’ row becomes ’open’
UPDATE deals SET status = 'open' WHERE status = 'active' OR status IS NULL;

-- Replace the old default and enforce allowed values
ALTER TABLE deals ALTER COLUMN status SET DEFAULT 'open';

-- Drop prior CHECK if any (none in 001, but be idempotent)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'deals_status_check' AND conrelid = 'deals'::regclass
  ) THEN
    ALTER TABLE deals DROP CONSTRAINT deals_status_check;
  END IF;
END $$;

ALTER TABLE deals
  ADD CONSTRAINT deals_status_check CHECK (status IN ('open', 'won', 'lost'));

-- ############################################################
-- ##  003_broadcast_recipient_wamid.sql
-- ############################################################

-- ============================================================
-- Broadcast recipient correlation + aggregate counts
--
-- Problem this solves:
--   * broadcast_recipients had no column to correlate with Meta’s
--     message id, so webhook status updates (sent/delivered/read)
--     could not be mirrored into the recipient row and the broadcast
--     aggregate counts never advanced.
--   * aggregate counts on `broadcasts` (sent/delivered/read/replied/
--     failed) were updated ad-hoc by the sender, which drifted quickly
--     once webhooks arrived out of band.
--
-- This migration:
--   1. Adds whatsapp_message_id (+ unique index) so webhooks can find
--      a recipient given Meta’s message id.
--   2. Adds a composite index on (broadcast_id, status) so the
--      aggregate trigger’s COUNT(*) FILTER scans are fast.
--   3. Installs an AFTER INSERT/UPDATE/DELETE trigger on
--      broadcast_recipients that re-aggregates the parent broadcasts
--      row. Keeps writer code trivial — the webhook + hook only touch
--      the recipient row; counts stay consistent automatically.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE broadcast_recipients
  ADD COLUMN IF NOT EXISTS whatsapp_message_id TEXT;

-- UNIQUE so webhook retries can’t create duplicate correlations.
CREATE UNIQUE INDEX IF NOT EXISTS idx_broadcast_recipients_wamid
  ON broadcast_recipients (whatsapp_message_id)
  WHERE whatsapp_message_id IS NOT NULL;

-- Fast path for the aggregate trigger’s COUNT(*) FILTER subqueries.
CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_broadcast_status
  ON broadcast_recipients (broadcast_id, status);

-- ============================================================
-- Aggregate trigger
-- ============================================================
CREATE OR REPLACE FUNCTION public.recompute_broadcast_counts(bid UUID)
RETURNS VOID AS $$
BEGIN
  UPDATE broadcasts b SET
    sent_count      = agg.sent_count,
    delivered_count = agg.delivered_count,
    read_count      = agg.read_count,
    replied_count   = agg.replied_count,
    failed_count    = agg.failed_count,
    updated_at      = NOW()
  FROM (
    SELECT
      COUNT(*) FILTER (WHERE status IN ('sent','delivered','read','replied')) AS sent_count,
      COUNT(*) FILTER (WHERE status IN ('delivered','read','replied'))        AS delivered_count,
      COUNT(*) FILTER (WHERE status IN ('read','replied'))                    AS read_count,
      COUNT(*) FILTER (WHERE status = 'replied')                              AS replied_count,
      COUNT(*) FILTER (WHERE status = 'failed')                               AS failed_count
    FROM broadcast_recipients
    WHERE broadcast_id = bid
  ) agg
  WHERE b.id = bid;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.broadcast_recipient_aggregate_trigger()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.recompute_broadcast_counts(OLD.broadcast_id);
    RETURN OLD;
  END IF;

  -- INSERT or UPDATE — only recompute when status changed (or on fresh insert)
  IF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status THEN
    PERFORM public.recompute_broadcast_counts(NEW.broadcast_id);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS broadcast_recipients_aggregate ON broadcast_recipients;
CREATE TRIGGER broadcast_recipients_aggregate
AFTER INSERT OR UPDATE OR DELETE ON broadcast_recipients
FOR EACH ROW EXECUTE FUNCTION public.broadcast_recipient_aggregate_trigger();

-- ############################################################
-- ##  004_contact_delete_set_null.sql
-- ############################################################

-- ============================================================
-- Allow contact deletion without wiping history.
--
-- broadcast_recipients.contact_id and deals.contact_id were declared
-- NOT NULL REFERENCES contacts(id) with no ON DELETE action, so
-- Postgres defaults to NO ACTION. The first time a user tried to
-- delete a contact that had ever received a broadcast or been
-- attached to a deal, the delete failed with:
--
--   ERROR 23503: update or delete on table "contacts" violates
--   foreign key constraint ... on table <other>
--
-- CASCADE is the wrong fix — it would silently wipe historical
-- broadcast recipient rows (breaking audit + retroactively moving
-- broadcasts.sent_count / delivered_count / read_count etc. via the
-- aggregate trigger) and deal rows.
--
-- SET NULL is the right fix: history rows survive with a NULL
-- contact_id. The UI is already null-safe (contact?.name ?? ’Unknown’,
-- contact?.phone, etc.).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ── broadcast_recipients.contact_id ────────────────────────────
ALTER TABLE broadcast_recipients
  ALTER COLUMN contact_id DROP NOT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'broadcast_recipients_contact_id_fkey'
      AND conrelid = 'broadcast_recipients'::regclass
  ) THEN
    ALTER TABLE broadcast_recipients
      DROP CONSTRAINT broadcast_recipients_contact_id_fkey;
  END IF;
END $$;

ALTER TABLE broadcast_recipients
  ADD CONSTRAINT broadcast_recipients_contact_id_fkey
    FOREIGN KEY (contact_id) REFERENCES contacts(id)
    ON DELETE SET NULL;

-- ── deals.contact_id ───────────────────────────────────────────
ALTER TABLE deals
  ALTER COLUMN contact_id DROP NOT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'deals_contact_id_fkey'
      AND conrelid = 'deals'::regclass
  ) THEN
    ALTER TABLE deals
      DROP CONSTRAINT deals_contact_id_fkey;
  END IF;
END $$;

ALTER TABLE deals
  ADD CONSTRAINT deals_contact_id_fkey
    FOREIGN KEY (contact_id) REFERENCES contacts(id)
    ON DELETE SET NULL;

-- ############################################################
-- ##  005_broadcast_counts_incremental.sql
-- ############################################################

-- ============================================================
-- Incremental broadcast aggregate trigger.
--
-- Migration 003 installed a trigger that recomputed every counter
-- (sent/delivered/read/replied/failed) via COUNT(*) FILTER on every
-- row change. For a 10k-recipient broadcast, the send loop produces
-- 10k INSERTs + 10k UPDATEs = 20k full aggregate scans, each walking
-- the (broadcast_id, status) index. Workable at small scale, but
-- O(n²) overall.
--
-- This migration replaces that with an incremental trigger that
-- adjusts the parent broadcast’s counts by ±1 based on the OLD →
-- NEW.status delta. O(1) per recipient change; no scans at all.
--
-- Semantic model (same as the lib/broadcast-status.ts "forward-only
-- ladder" in the webhook):
--   sent_count       = recipients whose status is at or past ’sent’
--   delivered_count  = ... at or past ’delivered’
--   read_count       = ... at or past ’read’
--   replied_count    = status = ’replied’
--   failed_count     = status = ’failed’
--
-- A webhook that advances a recipient pending → sent → delivered →
-- read → replied bumps every rung it crosses by 1. Going to ’failed’
-- only bumps failed_count (and can only happen from pending / sent,
-- enforced in the webhook).
--
-- Keeps the safety net: a public recompute_broadcast_counts() SQL
-- function is retained so ops can run it manually if counts ever
-- drift (e.g. after bulk DB surgery).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- Delta a single column by +1 / -1.
CREATE OR REPLACE FUNCTION public._bcast_bump(bid UUID, col TEXT, delta INT)
RETURNS VOID AS $$
BEGIN
  EXECUTE format(
    'UPDATE broadcasts SET %I = GREATEST(0, %I + $1), updated_at = NOW() WHERE id = $2',
    col, col
  ) USING delta, bid;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Columns this recipient’s status contributes to.
CREATE OR REPLACE FUNCTION public._bcast_cols_for_status(s TEXT)
RETURNS TEXT[] AS $$
BEGIN
  -- ’pending’ contributes to nothing.
  IF s = 'pending' THEN RETURN ARRAY[]::TEXT[]; END IF;
  IF s = 'sent'      THEN RETURN ARRAY['sent_count']; END IF;
  IF s = 'delivered' THEN RETURN ARRAY['sent_count','delivered_count']; END IF;
  IF s = 'read'      THEN RETURN ARRAY['sent_count','delivered_count','read_count']; END IF;
  IF s = 'replied'   THEN RETURN ARRAY['sent_count','delivered_count','read_count','replied_count']; END IF;
  IF s = 'failed'    THEN RETURN ARRAY['failed_count']; END IF;
  RETURN ARRAY[]::TEXT[];
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Replace the trigger body with the incremental version.
CREATE OR REPLACE FUNCTION public.broadcast_recipient_aggregate_trigger()
RETURNS TRIGGER AS $$
DECLARE
  old_cols TEXT[];
  new_cols TEXT[];
  c TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    new_cols := _bcast_cols_for_status(NEW.status);
    FOREACH c IN ARRAY new_cols LOOP
      PERFORM _bcast_bump(NEW.broadcast_id, c, 1);
    END LOOP;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    old_cols := _bcast_cols_for_status(OLD.status);
    FOREACH c IN ARRAY old_cols LOOP
      PERFORM _bcast_bump(OLD.broadcast_id, c, -1);
    END LOOP;
    RETURN OLD;
  END IF;

  -- UPDATE: only care if status changed.
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    old_cols := _bcast_cols_for_status(OLD.status);
    new_cols := _bcast_cols_for_status(NEW.status);
    -- Subtract the old contributions, add the new.
    FOREACH c IN ARRAY old_cols LOOP
      PERFORM _bcast_bump(NEW.broadcast_id, c, -1);
    END LOOP;
    FOREACH c IN ARRAY new_cols LOOP
      PERFORM _bcast_bump(NEW.broadcast_id, c, 1);
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Trigger itself remains the same (INSERT/UPDATE/DELETE) — just its
-- body has been replaced.

-- Safety net — rebuild counts from scratch. Retained as-is so ops can
-- run it on demand if something ever drifts. Matches the incremental
-- trigger’s semantic model exactly.
CREATE OR REPLACE FUNCTION public.recompute_broadcast_counts(bid UUID)
RETURNS VOID AS $$
BEGIN
  UPDATE broadcasts b SET
    sent_count      = agg.sent_count,
    delivered_count = agg.delivered_count,
    read_count      = agg.read_count,
    replied_count   = agg.replied_count,
    failed_count    = agg.failed_count,
    updated_at      = NOW()
  FROM (
    SELECT
      COUNT(*) FILTER (WHERE status IN ('sent','delivered','read','replied')) AS sent_count,
      COUNT(*) FILTER (WHERE status IN ('delivered','read','replied'))        AS delivered_count,
      COUNT(*) FILTER (WHERE status IN ('read','replied'))                    AS read_count,
      COUNT(*) FILTER (WHERE status = 'replied')                              AS replied_count,
      COUNT(*) FILTER (WHERE status = 'failed')                               AS failed_count
    FROM broadcast_recipients
    WHERE broadcast_id = bid
  ) agg
  WHERE b.id = bid;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ############################################################
-- ##  006_automations.sql
-- ############################################################

-- ============================================================
-- 006_automations.sql — Automations feature
--
-- Idempotent migration — safe to run multiple times.
-- Follows the same conventions as 001_initial_schema.sql:
--   IF NOT EXISTS on tables/indexes, DROP IF EXISTS before
--   re-creating policies/triggers (Postgres has no
--   CREATE POLICY IF NOT EXISTS).
-- ============================================================

-- ============================================================
-- AUTOMATIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS automations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  trigger_type TEXT NOT NULL,
  trigger_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  execution_count INTEGER NOT NULL DEFAULT 0,
  last_executed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_automations_user_id ON automations(user_id);
-- Partial index tuned for the engine’s hot path: find active automations
-- whose trigger_type matches the fired event. RLS then narrows by user_id.
CREATE INDEX IF NOT EXISTS idx_automations_active_trigger
  ON automations(trigger_type) WHERE is_active = TRUE;

ALTER TABLE automations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own automations" ON automations;
CREATE POLICY "Users can manage own automations" ON automations FOR ALL
  USING (auth.uid() = user_id);

DROP TRIGGER IF EXISTS set_updated_at ON automations;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON automations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- AUTOMATION_STEPS
--
-- `position`       — order within parent scope (root scope or a branch).
-- `parent_step_id` — NULL for root-level steps; set to the Condition
--                    step’s id for steps that live inside one of its
--                    branches.
-- `branch`         — NULL for root steps. For children of a Condition,
--                    ’yes’ or ’no’ identifying which path.
-- ============================================================
CREATE TABLE IF NOT EXISTS automation_steps (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  automation_id UUID NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  parent_step_id UUID REFERENCES automation_steps(id) ON DELETE CASCADE,
  branch TEXT CHECK (branch IN ('yes', 'no')),
  step_type TEXT NOT NULL,
  step_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  position INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_automation_steps_automation_id
  ON automation_steps(automation_id, position);
CREATE INDEX IF NOT EXISTS idx_automation_steps_parent
  ON automation_steps(parent_step_id) WHERE parent_step_id IS NOT NULL;

ALTER TABLE automation_steps ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage steps of own automations" ON automation_steps;
CREATE POLICY "Users can manage steps of own automations" ON automation_steps FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM automations a
      WHERE a.id = automation_steps.automation_id
        AND a.user_id = auth.uid()
    )
  );

-- ============================================================
-- AUTOMATION_LOGS
--
-- user_id is denormalized for simple RLS; contact_id is nullable so
-- history survives contact deletion (mirrors migration 004’s pattern
-- on broadcast_recipients / deals).
-- ============================================================
CREATE TABLE IF NOT EXISTS automation_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  automation_id UUID NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  trigger_event TEXT NOT NULL,
  steps_executed JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL CHECK (status IN ('success', 'partial', 'failed')),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_automation_logs_automation
  ON automation_logs(automation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_automation_logs_user ON automation_logs(user_id);

ALTER TABLE automation_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can view own automation logs" ON automation_logs;
CREATE POLICY "Users can view own automation logs" ON automation_logs FOR ALL
  USING (auth.uid() = user_id);

-- ============================================================
-- AUTOMATION_PENDING_EXECUTIONS
--
-- Queue row created when a running automation hits a `wait` step.
-- The cron endpoint drains rows where run_at <= now() and status =
-- ’pending’, flips them to ’running’, and resumes the automation
-- from `next_step_position` with the saved `context` jsonb.
--
-- Service-role only — writes never originate from the browser, and
-- the engine uses the service-role client. No user policy exposed.
-- ============================================================
CREATE TABLE IF NOT EXISTS automation_pending_executions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  automation_id UUID NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  log_id UUID REFERENCES automation_logs(id) ON DELETE CASCADE,
  parent_step_id UUID REFERENCES automation_steps(id) ON DELETE SET NULL,
  branch TEXT CHECK (branch IN ('yes', 'no')),
  next_step_position INTEGER NOT NULL,
  context JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'done', 'failed')),
  run_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_automation_pending_due
  ON automation_pending_executions(run_at) WHERE status = 'pending';

ALTER TABLE automation_pending_executions ENABLE ROW LEVEL SECURITY;
-- No SELECT/INSERT/UPDATE/DELETE policy for authenticated users — all
-- access is server-side via the service-role key.

-- ############################################################
-- ##  007_automations_increment_counter.sql
-- ############################################################

-- ============================================================
-- 007_automations_increment_counter.sql
--
-- Atomic increment of automations.execution_count + refresh of
-- last_executed_at. Called via PostgREST RPC from the engine.
--
-- Before this, the engine did a read-modify-write:
--   UPDATE automations SET execution_count = <cached + 1> WHERE id = ...
-- so two concurrent dispatches (e.g. the same automation firing for
-- two different contacts in the same second) could both read N and
-- both write N+1, permanently losing one count.
--
-- Idempotent — safe to re-run.
-- ============================================================

CREATE OR REPLACE FUNCTION increment_automation_execution_count(p_automation_id UUID)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE automations
  SET
    execution_count = execution_count + 1,
    last_executed_at = NOW()
  WHERE id = p_automation_id;
$$;

-- Only the service role needs to call this (engine uses the
-- service-role client). Explicitly lock anon / authenticated out so
-- an authenticated user can’t juice someone else’s counter via RPC.
REVOKE ALL ON FUNCTION increment_automation_execution_count(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION increment_automation_execution_count(UUID) FROM anon;
REVOKE ALL ON FUNCTION increment_automation_execution_count(UUID) FROM authenticated;
GRANT EXECUTE ON FUNCTION increment_automation_execution_count(UUID) TO service_role;

-- ############################################################
-- ##  008_profile_avatars_storage.sql
-- ############################################################

-- ============================================================
-- 008_profile_avatars_storage.sql
--
-- Creates the `avatars` Supabase Storage bucket and the RLS policies
-- that let each user manage only their own avatar file while letting
-- everyone read (so rendering <img> tags without signed URLs works).
--
-- File path convention used by the app:
--   avatars/{auth.uid()}/avatar-<timestamp>.<ext>
-- The policies rely on the first path segment matching auth.uid()::text.
--
-- Idempotent — safe to re-run.
-- ============================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'avatars',
  'avatars',
  TRUE,
  2097152, -- 2 MB
  ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Policies live on storage.objects. Drop-if-exists because Postgres
-- has no CREATE POLICY IF NOT EXISTS, and we want this migration to
-- re-run cleanly.
DROP POLICY IF EXISTS "Avatars are publicly readable" ON storage.objects;
CREATE POLICY "Avatars are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS "Users can upload their own avatar" ON storage.objects;
CREATE POLICY "Users can upload their own avatar"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'avatars'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "Users can update their own avatar" ON storage.objects;
CREATE POLICY "Users can update their own avatar"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'avatars'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "Users can delete their own avatar" ON storage.objects;
CREATE POLICY "Users can delete their own avatar"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'avatars'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- ############################################################
-- ##  009_message_actions.sql
-- ############################################################

-- ============================================================
-- Chat actions: reply linkage + reactions
--
-- Adds two things the chat UI now needs:
--
--   1. `messages.reply_to_message_id` — a self-FK so a message can
--      point at the message it replies to. We use the internal UUID
--      (not Meta’s message_id text), because Meta IDs aren’t unique
--      across phone numbers and can’t be FK-constrained. The webhook
--      resolves `context.id` from Meta into our internal UUID before
--      writing. ON DELETE SET NULL — a deleted parent must not nuke
--      its replies (which today never happens, but the constraint
--      should match intent).
--
--   2. `message_reactions` table — one row per (message, actor).
--      Reactions arrive concurrently from agents (UI) and customers
--      (webhook). A row-level uniqueness constraint enforces "one
--      reaction per actor per message" without read-modify-write
--      games on a JSONB column.
--
--      `conversation_id` is denormalised purely so Supabase Realtime
--      can filter on it with a plain `eq`. Realtime can’t join.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- 1. Reply linkage on messages
-- ============================================================
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS reply_to_message_id UUID
  REFERENCES messages(id) ON DELETE SET NULL;

-- Partial index — most messages aren’t replies, so skip nulls.
CREATE INDEX IF NOT EXISTS idx_messages_reply_to
  ON messages(reply_to_message_id)
  WHERE reply_to_message_id IS NOT NULL;

-- ============================================================
-- 2. message_reactions
-- ============================================================
CREATE TABLE IF NOT EXISTS message_reactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('customer', 'agent')),
  actor_id UUID,
  emoji TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (message_id, actor_type, actor_id)
);

CREATE INDEX IF NOT EXISTS idx_message_reactions_conversation
  ON message_reactions(conversation_id);

CREATE INDEX IF NOT EXISTS idx_message_reactions_message
  ON message_reactions(message_id);

ALTER TABLE message_reactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users see reactions on their conversations" ON message_reactions;
CREATE POLICY "Users see reactions on their conversations" ON message_reactions FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM conversations c
    WHERE c.id = message_reactions.conversation_id
      AND c.user_id = auth.uid()
  ));

DROP POLICY IF EXISTS "Users insert reactions on their conversations" ON message_reactions;
CREATE POLICY "Users insert reactions on their conversations" ON message_reactions FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM conversations c
    WHERE c.id = message_reactions.conversation_id
      AND c.user_id = auth.uid()
  ));

-- Agents may remove their own reactions. Customer reactions are managed
-- by the webhook (service-role bypass), not the UI.
DROP POLICY IF EXISTS "Users delete their own agent reactions" ON message_reactions;
CREATE POLICY "Users delete their own agent reactions" ON message_reactions FOR DELETE
  USING (
    actor_type = 'agent'
    AND actor_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = message_reactions.conversation_id
        AND c.user_id = auth.uid()
    )
  );

-- Agents may swap their own reaction emoji (UPDATE path is also used by
-- the upsert in /api/whatsapp/react).
DROP POLICY IF EXISTS "Users update their own agent reactions" ON message_reactions;
CREATE POLICY "Users update their own agent reactions" ON message_reactions FOR UPDATE
  USING (
    actor_type = 'agent'
    AND actor_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = message_reactions.conversation_id
        AND c.user_id = auth.uid()
    )
  );

-- Realtime — let the thread subscribe filtered by conversation_id.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'message_reactions'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE message_reactions;
  END IF;
END $$;

-- ############################################################
-- ##  010_flows.sql
-- ############################################################

-- ============================================================
-- Conversational Flows: stateful, branching WhatsApp chatbot.
--
-- What this migration adds:
--
--   1. `flows` — the definition envelope (name, trigger config,
--      entry node, fallback policy, status). One row per authored bot.
--
--   2. `flow_nodes` — the graph rows. Edges live INSIDE each node’s
--      `config` JSONB (e.g. each button row carries its own
--      `next_node_key`). Why edges-in-config rather than a separate
--      `flow_edges` table:
--        - The runner only ever asks "given current node X, where does
--          reply Y go?" — that’s a single-row lookup with the JSON
--          already on the row. Splitting edges out forces a join per
--          inbound message.
--        - The builder’s natural unit of edit is the node ("change this
--          button’s label and target"); a side table would force
--          coordinated inserts/deletes on every save.
--      Cross-node integrity is enforced at save-time by the validator
--      (mirrors what `automation_steps`/`validate.ts` already does).
--
--      `node_key` is a STABLE STRING (e.g. "menu_existing"), not the
--      UUID. Edge targets reference node_key, which means:
--        - Cloning a flow doesn’t require UUID rewriting in JSON edges.
--        - Templates ship with human-readable keys.
--        - Direct DB inspection is debuggable.
--      The (flow_id, node_key) UNIQUE constraint guarantees lookup
--      determinism.
--
--   3. `flow_runs` — per-contact runtime state machine. The linchpin
--      is the partial unique index `idx_one_active_run_per_contact`:
--      at most one ACTIVE run per (user_id, contact_id). Two concurrent
--      webhook deliveries trying to start a run both attempt INSERT;
--      the second fails with 23505 and the runner catches & exits.
--      No locking required.
--
--   4. `flow_run_events` — append-only audit. Used by the runner for
--      idempotency (refuses to advance twice on the same Meta
--      message_id) and by the future run-history viewer.
--
--   5. Widens `messages.content_type` CHECK to allow ’interactive’, and
--      adds `messages.interactive_reply_id`. With this, button/list
--      taps become first-class message rows with a queryable reply id
--      instead of getting silently coerced into the "Unsupported
--      message type" fallback in parseMessageContent.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- 1. Messages table — widen content_type, add interactive_reply_id
-- ============================================================

-- Drop & re-add the CHECK constraint to add ’interactive’ as an allowed
-- value. Migration 001 named it `messages_content_type_check` (Postgres
-- default for an inline CHECK on a TEXT column).
ALTER TABLE messages
  DROP CONSTRAINT IF EXISTS messages_content_type_check;

ALTER TABLE messages
  ADD CONSTRAINT messages_content_type_check
  CHECK (content_type IN (
    'text', 'image', 'document', 'audio', 'video',
    'location', 'template', 'interactive'
  ));

-- Reply id of the button / list row the customer tapped. NULL for
-- everything that isn’t an interactive reply. No FK — Meta button ids
-- are arbitrary user-chosen strings, not row references.
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS interactive_reply_id TEXT;

-- ============================================================
-- 2. flows
-- ============================================================
CREATE TABLE IF NOT EXISTS flows (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'archived')),
  trigger_type TEXT NOT NULL
    CHECK (trigger_type IN ('keyword', 'first_inbound_message', 'manual')),
  trigger_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- References `flow_nodes.node_key` (a string, not the UUID). NULL
  -- while the flow is being authored; required before activation
  -- (enforced by the validator, not at the DB level so drafts can save).
  entry_node_id TEXT,
  fallback_policy JSONB NOT NULL DEFAULT
    '{"on_unknown_reply":"reprompt","max_reprompts":2,"on_timeout_hours":24,"on_exhaust":"handoff"}'::jsonb,
  execution_count INTEGER NOT NULL DEFAULT 0,
  last_executed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Active-only lookups dominate the runner’s hot path. Partial index
-- keeps it small even when archived flows accumulate.
CREATE INDEX IF NOT EXISTS idx_flows_active_trigger
  ON flows(user_id, trigger_type)
  WHERE status = 'active';

ALTER TABLE flows ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own flows" ON flows;
CREATE POLICY "Users can manage own flows" ON flows FOR ALL
  USING (auth.uid() = user_id);

-- ============================================================
-- 3. flow_nodes
-- ============================================================
CREATE TABLE IF NOT EXISTS flow_nodes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  flow_id UUID NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
  node_key TEXT NOT NULL,
  node_type TEXT NOT NULL CHECK (node_type IN (
    'start',
    'send_buttons',
    'send_list',
    'send_message',
    'collect_input',
    'condition',
    'set_tag',
    'handoff',
    'http_fetch',
    'end'
  )),
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Reserved for the v2 react-flow canvas. v1 list editor leaves both
  -- at 0; carrying the columns now avoids a follow-up migration when
  -- the canvas ships.
  position_x INTEGER NOT NULL DEFAULT 0,
  position_y INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (flow_id, node_key)
);

CREATE INDEX IF NOT EXISTS idx_flow_nodes_flow
  ON flow_nodes(flow_id);

ALTER TABLE flow_nodes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage nodes on their flows" ON flow_nodes;
CREATE POLICY "Users manage nodes on their flows" ON flow_nodes FOR ALL
  USING (EXISTS (
    SELECT 1 FROM flows f
    WHERE f.id = flow_nodes.flow_id
      AND f.user_id = auth.uid()
  ));

-- ============================================================
-- 4. flow_runs
-- ============================================================
CREATE TABLE IF NOT EXISTS flow_runs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  flow_id UUID NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- contact_id intentionally SET NULL on delete (matches the
  -- automation_logs / broadcast_recipients pattern in migration 004):
  -- deleting a contact must not erase the historical audit trail.
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN (
    'active',           -- currently awaiting customer input
    'completed',        -- reached an end node naturally
    'handed_off',       -- ended via a handoff node
    'timed_out',        -- swept by the cron after fallback_policy.on_timeout_hours
    'paused_by_agent',  -- an agent manually replied; flow yielded
    'failed'            -- runner hit an unrecoverable error
  )),
  current_node_key TEXT,
  last_prompt_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  -- Captured collect_input values + http_fetch responses. Interpolated
  -- into downstream node configs at advance time.
  vars JSONB NOT NULL DEFAULT '{}'::jsonb,
  reprompt_count INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_advanced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  end_reason TEXT
);

-- Linchpin of idempotency / concurrency safety. At most one active run
-- per (user_id, contact_id). Two concurrent webhook deliveries each
-- trying to start a run will collide on this index; the second INSERT
-- fails with 23505 and the runner catches & returns consumed:true.
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_run_per_contact
  ON flow_runs(user_id, contact_id)
  WHERE status = 'active';

-- Cron sweep query: "find active runs older than X hours" needs to be
-- index-supported so the sweeper stays cheap as flow volume grows.
CREATE INDEX IF NOT EXISTS idx_flow_runs_active_advanced
  ON flow_runs(last_advanced_at)
  WHERE status = 'active';

-- Detail / history page queries: "list runs for this flow, newest first".
CREATE INDEX IF NOT EXISTS idx_flow_runs_flow_started
  ON flow_runs(flow_id, started_at DESC);

ALTER TABLE flow_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users see own flow runs" ON flow_runs;
CREATE POLICY "Users see own flow runs" ON flow_runs FOR SELECT
  USING (auth.uid() = user_id);

-- The runner uses service_role for all writes; users never INSERT /
-- UPDATE / DELETE flow_runs from the client. Omitting those policies
-- keeps the surface tight (mirrors automation_pending_executions).

-- ============================================================
-- 5. flow_run_events
-- ============================================================
CREATE TABLE IF NOT EXISTS flow_run_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  flow_run_id UUID NOT NULL REFERENCES flow_runs(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'started',
    'node_entered',
    'message_sent',
    'reply_received',
    'fallback_fired',
    'handoff',
    'timeout',
    'error',
    'completed'
  )),
  node_key TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Idempotency check in the runner needs fast lookup by
-- (flow_run_id, event_type, payload->>’meta_message_id’). The runner
-- does the JSONB extraction client-side; index just needs the first
-- two columns to narrow.
CREATE INDEX IF NOT EXISTS idx_flow_run_events_run_type
  ON flow_run_events(flow_run_id, event_type);

-- History viewer: reverse-chronological scan per run.
CREATE INDEX IF NOT EXISTS idx_flow_run_events_run_time
  ON flow_run_events(flow_run_id, created_at DESC);

ALTER TABLE flow_run_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users see events on their runs" ON flow_run_events;
CREATE POLICY "Users see events on their runs" ON flow_run_events FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM flow_runs r
    WHERE r.id = flow_run_events.flow_run_id
      AND r.user_id = auth.uid()
  ));

-- ============================================================
-- 6. updated_at trigger on flows
-- ============================================================
-- Reuses update_updated_at_column() from migration 001. Trigger name
-- matches the convention used on every other table that has one
-- (see migration 001 lines 361-367).
DROP TRIGGER IF EXISTS set_updated_at ON flows;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON flows
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- 7. Realtime publication
-- ============================================================
-- Add flow_runs so the inbox can render "this contact is in flow X at
-- node Y" live as the runner advances. Other flow tables don’t need
-- realtime — the builder reads on demand, the runner is server-side.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'flow_runs'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE flow_runs;
  END IF;
END $$;

-- ############################################################
-- ##  011_profile_beta_features.sql
-- ############################################################

-- ============================================================
-- Per-account beta feature flag column on `profiles`.
--
-- Adds an array of opted-in beta feature keys to each profile row.
-- Currently used to gate the Flows feature (`’flows’`); shape is
-- generic so subsequent betas (e.g. `’ai_replies’`, `’voice_notes’`)
-- can land in this column without another migration.
--
-- Why a per-account flag rather than a global env var:
--   - Self-hosted wacrm instances are multi-user (small teams, shared
--     workspaces). A global flag would force every account on the
--     instance to opt into a not-yet-stable feature simultaneously.
--   - The owner wanted to dogfood the feature on their own account
--     before exposing it to teammates. Flipping a column via
--     Supabase Studio (`UPDATE profiles SET beta_features = ...
--     WHERE user_id = ’<theirs>’`) is the lowest-friction toggle.
--   - DB-managed flags survive env rotation, deploy-restart timing,
--     and (since beta_features is a TEXT[]) extend naturally to
--     additional features without further schema work.
--
-- Default is the empty array, so every existing profile row opts
-- out of every beta feature on apply. NOT NULL keeps callers from
-- having to defend against `beta_features == null` at every site.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS beta_features TEXT[]
    NOT NULL
    DEFAULT ARRAY[]::TEXT[];

-- No new RLS policy needed: the existing `Users can view own profile` /
-- `Users can update own profile` policies (migration 001) already gate
-- access to this column. Server-side reads via service_role bypass RLS
-- as they do for every other column.
--
-- No index needed: the column is read on the login codepath (one row
-- lookup by primary key / user_id, both already indexed) and very
-- rarely written.

-- ############################################################
-- ##  012_flows_increment_counter.sql
-- ############################################################

-- ============================================================
-- 012_flows_increment_counter.sql
--
-- Atomic increment of flows.execution_count + refresh of
-- last_executed_at. Called via PostgREST RPC from the engine.
--
-- Before this, startNewRun did a read-modify-write:
--   UPDATE flows SET execution_count = <cached + 1> WHERE id = ...
-- so two concurrent dispatches (e.g. two webhooks for the same flow
-- starting runs for different contacts in the same second) could both
-- read N and both write N+1, permanently losing one count.
--
-- Mirrors migration 007 for automations — same shape, same security
-- posture. Idempotent: safe to re-run.
-- ============================================================

CREATE OR REPLACE FUNCTION increment_flow_execution_count(p_flow_id UUID)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE flows
  SET
    execution_count = execution_count + 1,
    last_executed_at = NOW()
  WHERE id = p_flow_id;
$$;

-- Only the service role needs to call this (engine uses the
-- service-role client). Explicitly lock anon / authenticated out so
-- an authenticated user can’t juice someone else’s counter via RPC.
REVOKE ALL ON FUNCTION increment_flow_execution_count(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION increment_flow_execution_count(UUID) FROM anon;
REVOKE ALL ON FUNCTION increment_flow_execution_count(UUID) FROM authenticated;
GRANT EXECUTE ON FUNCTION increment_flow_execution_count(UUID) TO service_role;

-- ############################################################
-- ##  013_whatsapp_config_phone_number_id_unique.sql
-- ############################################################

-- ============================================================
-- whatsapp_config: enforce one user per phone_number_id
--
-- The webhook routes inbound messages by `phone_number_id` and uses
-- `.single()` to find the owning config row. If two users have saved
-- the same `phone_number_id`, `.single()` errors PGRST116 ("multiple
-- rows returned") and the webhook silently drops every inbound
-- message — see issue #136.
--
-- wacrm is single-tenant per WhatsApp number by design (RLS on
-- conversations / messages is `auth.uid() = user_id`, so another user
-- physically cannot read a conversation routed to a different owner).
-- A UNIQUE constraint at the DB level makes that intent enforceable
-- and stops races between the app-level check and the insert.
--
-- ─── On existing data ───────────────────────────────────────────
-- If duplicates already exist in production, this migration FAILS
-- LOUDLY rather than silently dropping rows. Auto-deduping would
-- destroy user data (encrypted tokens, connection state) — the
-- operator has to choose which user keeps the number. To resolve:
--
--   SELECT phone_number_id, array_agg(user_id) AS owners
--   FROM whatsapp_config
--   GROUP BY phone_number_id
--   HAVING count(*) > 1;
--
-- Then DELETE the duplicate rows you don’t want to keep and re-run
-- migrations.
--
-- Idempotent — safe to run multiple times once the constraint is in
-- place.
-- ============================================================

-- 1. Fail loudly if duplicates exist. Spelling out the conflicting
--    phone_number_id and the user_ids that own it gives the operator
--    a copy-pasteable starting point.
DO $$
DECLARE
  conflict_count INT;
  sample TEXT;
BEGIN
  SELECT count(*) INTO conflict_count
  FROM (
    SELECT phone_number_id
    FROM whatsapp_config
    GROUP BY phone_number_id
    HAVING count(*) > 1
  ) dupes;

  IF conflict_count > 0 THEN
    SELECT string_agg(
      phone_number_id || ' -> [' || array_to_string(owners, ', ') || ']',
      E'\n  '
    )
    INTO sample
    FROM (
      SELECT phone_number_id, array_agg(user_id::text) AS owners
      FROM whatsapp_config
      GROUP BY phone_number_id
      HAVING count(*) > 1
    ) dupe_detail;

    RAISE EXCEPTION
      E'Cannot add UNIQUE(phone_number_id) on whatsapp_config — % phone_number_id value(s) are claimed by more than one user:\n  %\nDelete the duplicate rows you do not want to keep (see migration comment), then re-run migrations.',
      conflict_count,
      sample;
  END IF;
END $$;

-- 2. Add the UNIQUE constraint. PostgreSQL has no "ADD CONSTRAINT IF
--    NOT EXISTS", so guard via pg_constraint.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'whatsapp_config_phone_number_id_key'
      AND conrelid = 'whatsapp_config'::regclass
  ) THEN
    ALTER TABLE whatsapp_config
      ADD CONSTRAINT whatsapp_config_phone_number_id_key
      UNIQUE (phone_number_id);
  END IF;
END $$;

-- ############################################################
-- ##  014_message_templates_meta_integration.sql
-- ############################################################

-- ============================================================
-- message_templates: Meta-integration columns + raw-enum status
--
-- Why this exists:
--   The original schema (001) treated message_templates as a local
--   catalog with a TitleCase status (’Draft’|’Pending’|’Approved’|
--   ’Rejected’). When the sync route imports from Meta, several of
--   Meta’s real statuses (PAUSED, DISABLED, IN_APPEAL, PENDING_REVIEW)
--   got collapsed into the four-bucket TitleCase set — losing
--   information that the upcoming submit / edit / resubmit flows
--   need (e.g. a PAUSED template is recoverable; a DISABLED one is
--   gone for 30 days; an IN_APPEAL one shouldn’t be edited).
--
--   This migration switches `status` to the raw Meta enum and adds
--   the columns the submit/webhook/edit flows need:
--
--     - sample_values    JSONB     {body: string[], header: string[]}
--                                  required by Meta for variable templates
--     - meta_template_id TEXT      Meta’s id once the template is
--                                  submitted; used as hsm_id on edit/delete
--                                  so we scope to a single language
--     - rejection_reason TEXT      surfaced from webhook on REJECTED
--     - quality_score    TEXT      GREEN | YELLOW | RED, from webhook
--     - header_handle    TEXT      from Resumable Upload, for media headers
--     - header_media_url TEXT      URL fallback for media headers (v1 path)
--     - submission_error TEXT      last 4xx from Meta on submit, for retry
--     - last_submitted_at          rate-limit awareness (100 creates/hour)
--
--   Also adds a unique index on (user_id, name, language) so the sync
--   upsert can match on it instead of select-then-insert, and so users
--   can’t create two local rows for the same Meta template variant.
--
--   Buttons CHECK enforces a shape guard (array of objects with a
--   recognised `type`) at the DB level — strict per-type validation
--   lives in the API layer so error messages can be specific.
--
-- Idempotent — safe to re-run.
-- ============================================================

-- 1. New columns. ADD COLUMN IF NOT EXISTS is idempotent.
ALTER TABLE message_templates
  ADD COLUMN IF NOT EXISTS sample_values JSONB,
  ADD COLUMN IF NOT EXISTS meta_template_id TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS quality_score TEXT,
  ADD COLUMN IF NOT EXISTS header_handle TEXT,
  ADD COLUMN IF NOT EXISTS header_media_url TEXT,
  ADD COLUMN IF NOT EXISTS submission_error TEXT,
  ADD COLUMN IF NOT EXISTS last_submitted_at TIMESTAMPTZ;

-- 2. quality_score CHECK — GREEN / YELLOW / RED only (or NULL).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'message_templates_quality_score_check'
      AND conrelid = 'message_templates'::regclass
  ) THEN
    ALTER TABLE message_templates
      ADD CONSTRAINT message_templates_quality_score_check
      CHECK (quality_score IS NULL OR quality_score IN ('GREEN', 'YELLOW', 'RED'));
  END IF;
END $$;

-- 3. status: swap TitleCase enum for raw Meta enum.
--    Order: drop old check → backfill data → add new check → update default.
--    Doing it in this order means rows are momentarily check-free, but
--    the backfill is a single UPDATE so the window is microseconds.
DO $$
BEGIN
  -- Drop the legacy check by introspecting pg_constraint (the original
  -- constraint name from migration 001 is auto-generated; match by
  -- column + table).
  IF EXISTS (
    SELECT 1
    FROM pg_constraint c
    WHERE c.conrelid = 'message_templates'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%Draft%Pending%Approved%Rejected%'
  ) THEN
    EXECUTE (
      SELECT 'ALTER TABLE message_templates DROP CONSTRAINT ' || quote_ident(conname)
      FROM pg_constraint c
      WHERE c.conrelid = 'message_templates'::regclass
        AND c.contype = 'c'
        AND pg_get_constraintdef(c.oid) ILIKE '%status%Draft%Pending%Approved%Rejected%'
      LIMIT 1
    );
  END IF;
END $$;

-- Backfill existing rows. Idempotent — already-uppercase rows are no-ops.
UPDATE message_templates SET status = 'DRAFT'    WHERE status = 'Draft';
UPDATE message_templates SET status = 'PENDING'  WHERE status = 'Pending';
UPDATE message_templates SET status = 'APPROVED' WHERE status = 'Approved';
UPDATE message_templates SET status = 'REJECTED' WHERE status = 'Rejected';

-- Add the raw-enum check.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'message_templates_status_meta_check'
      AND conrelid = 'message_templates'::regclass
  ) THEN
    ALTER TABLE message_templates
      ADD CONSTRAINT message_templates_status_meta_check
      CHECK (status IN (
        'DRAFT',
        'PENDING',
        'APPROVED',
        'REJECTED',
        'PAUSED',
        'DISABLED',
        'IN_APPEAL',
        'PENDING_DELETION'
      ));
  END IF;
END $$;

-- New default for fresh inserts.
ALTER TABLE message_templates ALTER COLUMN status SET DEFAULT 'DRAFT';

-- 4. buttons shape guard. Postgres disallows subqueries in CHECK
--    constraints, so we can only assert the outer shape here (is-array
--    + max length). Per-element type validation (recognised `type`
--    values, max counts per type, QUICK_REPLY-vs-CTA exclusivity, URL
--    example required when {{1}} is present) lives in the API
--    validators in src/lib/whatsapp/template-validators.ts — that’s
--    where error messages can be specific to the offending button
--    anyway.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'message_templates_buttons_shape_check'
      AND conrelid = 'message_templates'::regclass
  ) THEN
    ALTER TABLE message_templates
      ADD CONSTRAINT message_templates_buttons_shape_check
      CHECK (
        buttons IS NULL
        OR (
          jsonb_typeof(buttons) = 'array'
          AND jsonb_array_length(buttons) <= 10
        )
      );
  END IF;
END $$;

-- 5. Unique index on (user_id, name, language). Fails loudly on
--    duplicates rather than dropping rows — the operator picks which
--    one to keep (same pattern as migration 013).
DO $$
DECLARE
  dupe_count INT;
  sample TEXT;
BEGIN
  SELECT count(*) INTO dupe_count
  FROM (
    SELECT user_id, name, language
    FROM message_templates
    GROUP BY user_id, name, language
    HAVING count(*) > 1
  ) dupes;

  IF dupe_count > 0 THEN
    SELECT string_agg(
      user_id::text || ' / ' || name || ' / ' || COALESCE(language, '(null)') ||
        ' (' || count || ' rows)',
      E'\n  '
    )
    INTO sample
    FROM (
      SELECT user_id, name, language, count(*) AS count
      FROM message_templates
      GROUP BY user_id, name, language
      HAVING count(*) > 1
    ) dupe_detail;

    RAISE EXCEPTION
      E'Cannot add UNIQUE(user_id, name, language) on message_templates — % duplicate combination(s):\n  %\nDelete the rows you do not want to keep, then re-run migrations.',
      dupe_count, sample;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS message_templates_user_name_language_key
  ON message_templates (user_id, name, language);

-- 6. Lookup index for the webhook handler — incoming events identify
--    templates by (waba_id, meta_template_id). meta_template_id is the
--    discriminator we’ll match on.
CREATE INDEX IF NOT EXISTS idx_message_templates_meta_template_id
  ON message_templates (meta_template_id)
  WHERE meta_template_id IS NOT NULL;

-- ############################################################
-- ##  015_whatsapp_config_registration.sql
-- ############################################################

-- ============================================================
-- whatsapp_config: track Meta Cloud API registration state
--
-- Why this exists:
--   Saving a row to whatsapp_config does NOT make a phone number
--   actually receive webhook events from Meta. Two extra Cloud API
--   calls are required:
--
--     POST /{phone_number_id}/register     — subscribes the number
--                                            with a 2FA PIN, makes
--                                            it routable to OUR app
--     POST /{waba_id}/subscribed_apps      — subscribes the WABA
--                                            (one-time per app, but
--                                            idempotent so we can
--                                            call on every save)
--
--   Until those two complete successfully, Meta routes inbound
--   events to whichever app last registered the number (often the
--   one that did Embedded Signup originally). Symptom: a second
--   wacrm user adds a second number under the same WABA, the UI
--   reports "Connected" because metadata verification succeeds,
--   but Meta’s activity log shows zero events for that number.
--
--   These columns let the UI distinguish "credentials saved" from
--   "actually live" and let users retry registration without
--   re-entering everything.
--
-- Backfill: every column is nullable. Existing rows survive with
-- NULL values; the UI shows them as "registration status unknown —
-- click Verify Registration" and the diagnostic endpoint fills the
-- timestamps on the next probe.
--
-- Idempotent — safe to re-run.
-- ============================================================

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS registered_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS subscribed_apps_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_registration_error TEXT;

-- Index supports the "find all numbers awaiting registration"
-- query a future admin dashboard might want; cheap to maintain.
CREATE INDEX IF NOT EXISTS idx_whatsapp_config_registered_at
  ON whatsapp_config (registered_at)
  WHERE registered_at IS NULL;

-- ############################################################
-- ##  016_flow_media.sql
-- ############################################################

-- ============================================================
-- 016_flow_media.sql
--
-- Adds support for media nodes in conversational flows:
--
--   1. New ’send_media’ value on `flow_nodes.node_type` CHECK
--      constraint. Mirrors the same drop-and-recreate pattern migration
--      010 used to land the original list. The node config lives in
--      JSONB and is shape-checked by the validator + TS types, not the
--      DB.
--
--   2. `flow-media` Supabase Storage bucket where the builder uploads
--      the file the customer will receive. Public bucket so Meta can
--      pull the URL without auth — same trade-off as the avatars
--      bucket (see migration 008). Per-user RLS on writes scopes the
--      bucket so one tenant can’t read/overwrite another’s media.
--
--      Path convention:
--        flow-media/{auth.uid()}/<timestamp>-<basename>.<ext>
--      First path segment must equal auth.uid()::text — same shape
--      migration 008 uses for avatars so the policy code reads the
--      same.
--
--      Size limit 16 MB — Meta’s WhatsApp Cloud API caps documents at
--      100 MB but videos at 16 MB and images at 5 MB; we pick the
--      tightest universal cap that still works for the document case
--      that prompted this feature (PDF invoices / receipts).
--
-- Idempotent — safe to re-run.
-- ============================================================

-- ============================================================
-- 1. flow_nodes.node_type — add ’send_media’
-- ============================================================
ALTER TABLE flow_nodes
  DROP CONSTRAINT IF EXISTS flow_nodes_node_type_check;

ALTER TABLE flow_nodes
  ADD CONSTRAINT flow_nodes_node_type_check
  CHECK (node_type IN (
    'start',
    'send_buttons',
    'send_list',
    'send_message',
    'send_media',
    'collect_input',
    'condition',
    'set_tag',
    'handoff',
    'http_fetch',
    'end'
  ));

-- ============================================================
-- 2. flow-media storage bucket
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'flow-media',
  'flow-media',
  TRUE,
  16777216, -- 16 MB (Meta video cap; documents/images fit under this)
  ARRAY[
    -- Images
    'image/png', 'image/jpeg', 'image/webp',
    -- Videos
    'video/mp4', 'video/3gpp',
    -- Documents
    'application/pdf',
    'application/vnd.ms-powerpoint',
    'application/msword',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Policies live on storage.objects. Same drop-then-create pattern as
-- migration 008 (no CREATE POLICY IF NOT EXISTS in Postgres).
DROP POLICY IF EXISTS "Flow media is publicly readable" ON storage.objects;
CREATE POLICY "Flow media is publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'flow-media');

DROP POLICY IF EXISTS "Users can upload their own flow media" ON storage.objects;
CREATE POLICY "Users can upload their own flow media"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'flow-media'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "Users can update their own flow media" ON storage.objects;
CREATE POLICY "Users can update their own flow media"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'flow-media'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "Users can delete their own flow media" ON storage.objects;
CREATE POLICY "Users can delete their own flow media"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'flow-media'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- ############################################################
-- ##  017_account_sharing.sql
-- ############################################################

-- ============================================================
-- 017_account_sharing.sql — Multi-user accounts (foundation)
--
-- Turns wacrm from single-tenant-per-user into multi-tenant-per-
-- account. Every existing user becomes the sole `owner` of a
-- freshly-created account; every existing row is backfilled with
-- that account’s id. Post-apply behaviour is identical to before
-- *until* a teammate is invited (which lands in later PRs).
--
-- What this migration does
--   1. Introduces `account_role_enum` and tables `accounts` /
--      `account_invitations`.
--   2. Adds an `is_account_member(account_id, min_role)` SECURITY
--      DEFINER helper used by every policy below.
--   3. Adds `account_id` (+ `account_role` on `profiles`) to every
--      table that previously carried a `user_id` FK to auth.users.
--   4. Backfills one account per existing user and propagates
--      `account_id` to every domain row.
--   5. Drops the old `auth.uid() = user_id` policies and replaces
--      them with membership-checked equivalents. Viewers may read;
--      agents+ may write to operational data; admins+ may write to
--      settings-class tables.
--   6. Swaps `whatsapp_config.UNIQUE(user_id)` for
--      `UNIQUE(account_id)` — one WhatsApp number per account.
--   7. Swaps the `flow_runs` "one active run per (user_id, contact)"
--      unique index for `(account_id, contact_id)`.
--   8. Replaces `handle_new_user` so new signups receive a freshly-
--      created personal account *and* the `owner` role atomically.
--
-- What this migration does NOT touch
--   - `profiles.role TEXT` (legacy, unused) stays. Flag for removal
--     in a later cleanup.
--   - The `user_id` columns on domain tables stay too — they still
--     identify "the agent who owns this row" (assignment, audit).
--     They are *no longer* used for tenancy isolation.
--   - Storage buckets (avatars, flow-media) stay user-scoped. A
--     later migration will rescope flow-media to account paths.
--   - No user-facing UI changes — those are gated separately on
--     `profiles.beta_features` containing ’account_sharing’ in the
--     follow-up PRs.
--
-- Idempotent — safe to run multiple times. New columns use
-- IF NOT EXISTS; policies / triggers / indexes are dropped before
-- recreate (Postgres has no CREATE POLICY IF NOT EXISTS).
-- ============================================================

-- ============================================================
-- TYPES
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'account_role_enum') THEN
    CREATE TYPE account_role_enum AS ENUM ('owner', 'admin', 'agent', 'viewer');
  END IF;
END $$;

-- ============================================================
-- ACCOUNTS
-- ============================================================
CREATE TABLE IF NOT EXISTS accounts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  -- owner_user_id is denormalised for fast "is this user the owner of
  -- their account" reads and for the one-account-per-user invariant
  -- below. The source of truth for membership is profiles.account_id.
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One account per user (the locked design decision — single
-- membership). Drops automatically if we ever relax to many-to-many.
CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_one_per_owner
  ON accounts(owner_user_id);

ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON accounts;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON accounts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- ACCOUNT_INVITATIONS
--
-- One row per outstanding invite link. We store `token_hash` (SHA-
-- 256) rather than the raw token so a leaked DB snapshot doesn’t
-- yield a usable invite. The plaintext token is returned exactly
-- once by the POST endpoint at creation time and never persisted.
-- ============================================================
CREATE TABLE IF NOT EXISTS account_invitations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  role account_role_enum NOT NULL CHECK (role <> 'owner'),
  created_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  label TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  accepted_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_account_invitations_account_pending
  ON account_invitations(account_id, expires_at)
  WHERE accepted_at IS NULL;

ALTER TABLE account_invitations ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- PROFILE EXTENSION
--
-- account_role lives on profiles (not a separate memberships table)
-- because the design is one-account-per-user; this keeps reads cheap
-- (one row, already loaded by the auth hook).
--
-- Added BEFORE the is_account_member helper below because LANGUAGE
-- sql functions resolve column references at CREATE time (unlike
-- plpgsql, which defers to call time).
-- ============================================================
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS account_role account_role_enum;

CREATE INDEX IF NOT EXISTS idx_profiles_account_role
  ON profiles(account_id, account_role);

-- ============================================================
-- MEMBERSHIP HELPER
--
-- SECURITY DEFINER so the policy body can read `profiles` without
-- recursive RLS evaluation. Returns true iff `auth.uid()` is a
-- member of `target_account_id` with at least `min_role`.
--
-- Role hierarchy: owner > admin > agent > viewer.
-- ============================================================
CREATE OR REPLACE FUNCTION is_account_member(
  target_account_id UUID,
  min_role account_role_enum DEFAULT 'viewer'
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      AND CASE p.account_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
        >=
          CASE min_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
  );
$$;

ALTER FUNCTION is_account_member(UUID, account_role_enum) OWNER TO postgres;
GRANT EXECUTE ON FUNCTION is_account_member(UUID, account_role_enum) TO authenticated, service_role;

-- ============================================================
-- ADD account_id TO EVERY PARENT TENANT TABLE
--
-- Nullable for now — backfill runs below, then NOT NULL applied at
-- the end. Indexes too: every "list mine" query becomes "list my
-- account’s", so account_id is the new hot lookup key.
-- ============================================================
ALTER TABLE contacts                       ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE tags                           ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE custom_fields                  ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE contact_notes                  ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE conversations                  ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE whatsapp_config                ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE message_templates              ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE pipelines                      ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE deals                          ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE broadcasts                     ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE automations                    ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE automation_logs                ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE automation_pending_executions  ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE flows                          ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE flow_runs                      ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;

-- ============================================================
-- BACKFILL
--
-- Order is load-bearing:
--   0. Heal orphaned auth.users that never got a profile row.
--   1. Create one account per existing profile (the existing user
--      is the owner).
--   2. Stamp profile.account_id / account_role from the row above.
--   3. Propagate account_id to every domain table via the profile.
--   4. Apply NOT NULL on every account_id column.
--
-- Wrapped in a DO block so a partially-applied migration (e.g.
-- accounts already exist but propagation didn’t finish) re-converges
-- on re-run rather than duplicating accounts.
-- ============================================================
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'contacts', 'tags', 'custom_fields', 'contact_notes',
    'conversations', 'whatsapp_config', 'message_templates',
    'pipelines', 'deals', 'broadcasts',
    'automations', 'automation_logs', 'automation_pending_executions',
    'flows', 'flow_runs'
  ];
BEGIN
  -- (0) Heal orphaned users. The pre-017 signup trigger (migration
  -- 001) inserted the profile inside an `EXCEPTION WHEN OTHERS ...
  -- RAISE WARNING; RETURN NEW` block, so a signup could leave an
  -- auth.users row with no matching profiles row. Those orphans would
  -- be skipped by step (1) below, get no account, and — if they own
  -- any domain rows (pre-017 RLS only required auth.uid() = user_id,
  -- not a profile) — leave account_id NULL and abort the SET NOT NULL
  -- step. Backfilling the missing profile first keys the whole backfill
  -- off auth.users instead of profiles, so every authenticated user is
  -- migrated and no domain row can be left without an account.
  -- full_name / email are NOT NULL on profiles, hence the COALESCE.
  INSERT INTO public.profiles (user_id, full_name, email)
  SELECT u.id,
         COALESCE(u.raw_user_meta_data->>'full_name', ''),
         COALESCE(u.email, '')
  FROM auth.users u
  WHERE NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.user_id = u.id
  );

  -- (1) Create one account per existing profile whose user does not
  -- yet own one. Idempotent: skips users that already have an account.
  INSERT INTO accounts (name, owner_user_id)
  SELECT COALESCE(NULLIF(p.full_name, ''), p.email, 'My account'),
         p.user_id
  FROM profiles p
  WHERE NOT EXISTS (
    SELECT 1 FROM accounts a WHERE a.owner_user_id = p.user_id
  );

  -- (2) Stamp profile.account_id / account_role for every profile that
  -- hasn’t been linked yet.
  UPDATE profiles p
  SET account_id   = a.id,
      account_role = 'owner'
  FROM accounts a
  WHERE a.owner_user_id = p.user_id
    AND p.account_id IS NULL;

  -- (3) Propagate account_id to every domain table. Uses the row’s
  -- existing user_id → profiles.user_id → profiles.account_id chain.
  -- Only updates rows where account_id IS NULL so a re-run is cheap.
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format($f$
      UPDATE %I t
      SET account_id = p.account_id
      FROM profiles p
      WHERE t.user_id = p.user_id
        AND t.account_id IS NULL
    $f$, v_table);
  END LOOP;
END $$;

-- (4) NOT NULL — split out from the DO block so DDL changes happen
-- at the top transactional level. Idempotent: NOT NULL on an
-- already-NOT NULL column is a no-op error-free.
ALTER TABLE profiles                       ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE profiles                       ALTER COLUMN account_role SET NOT NULL;
ALTER TABLE contacts                       ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE tags                           ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE custom_fields                  ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE contact_notes                  ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE conversations                  ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE whatsapp_config                ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE message_templates              ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE pipelines                      ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE deals                          ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE broadcasts                     ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE automations                    ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE automation_logs                ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE automation_pending_executions  ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE flows                          ALTER COLUMN account_id   SET NOT NULL;
ALTER TABLE flow_runs                      ALTER COLUMN account_id   SET NOT NULL;

-- ============================================================
-- INDEXES ON account_id (every parent — these are the new hot keys)
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_contacts_account                ON contacts(account_id);
CREATE INDEX IF NOT EXISTS idx_tags_account                    ON tags(account_id);
CREATE INDEX IF NOT EXISTS idx_custom_fields_account           ON custom_fields(account_id);
CREATE INDEX IF NOT EXISTS idx_contact_notes_account           ON contact_notes(account_id);
CREATE INDEX IF NOT EXISTS idx_conversations_account           ON conversations(account_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_config_account         ON whatsapp_config(account_id);
CREATE INDEX IF NOT EXISTS idx_message_templates_account       ON message_templates(account_id);
CREATE INDEX IF NOT EXISTS idx_pipelines_account               ON pipelines(account_id);
CREATE INDEX IF NOT EXISTS idx_deals_account                   ON deals(account_id);
CREATE INDEX IF NOT EXISTS idx_broadcasts_account              ON broadcasts(account_id);
CREATE INDEX IF NOT EXISTS idx_automations_account             ON automations(account_id);
CREATE INDEX IF NOT EXISTS idx_automation_logs_account         ON automation_logs(account_id);
CREATE INDEX IF NOT EXISTS idx_automation_pending_account      ON automation_pending_executions(account_id);
CREATE INDEX IF NOT EXISTS idx_flows_account                   ON flows(account_id);
CREATE INDEX IF NOT EXISTS idx_flow_runs_account               ON flow_runs(account_id);

-- ============================================================
-- whatsapp_config: one WhatsApp number per ACCOUNT
--
-- Was UNIQUE(user_id). Same number cannot be configured by two
-- accounts; same account cannot register two numbers. If multi-
-- number-per-account is ever wanted, drop the unique and add a
-- "primary" boolean.
-- ============================================================
ALTER TABLE whatsapp_config DROP CONSTRAINT IF EXISTS whatsapp_config_user_id_key;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'whatsapp_config_account_id_key'
  ) THEN
    ALTER TABLE whatsapp_config ADD CONSTRAINT whatsapp_config_account_id_key UNIQUE (account_id);
  END IF;
END $$;

-- ============================================================
-- flow_runs: idempotency key swaps to (account_id, contact_id)
--
-- The "at most one active run per contact" invariant is per-account
-- now — two accounts that happen to share a contact phone number
-- must be able to run their own flows independently.
-- ============================================================
DROP INDEX IF EXISTS idx_one_active_run_per_contact;
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_run_per_contact
  ON flow_runs(account_id, contact_id)
  WHERE status = 'active';

-- ============================================================
-- RLS REWRITE — PARENT TABLES
--
-- Replaces every `auth.uid() = user_id` policy with the membership
-- check. Three policy tiers:
--   - viewer    : SELECT  (read-only)
--   - agent+    : SELECT + INSERT/UPDATE/DELETE (operational data)
--   - admin+    : same  + write paths on settings-class tables
--
-- The legacy `user_id` column stays on every row (still useful for
-- assignment + audit) but is no longer consulted for isolation.
-- ============================================================

-- Make the RLS rewrite re-runnable. CREATE POLICY has no IF NOT EXISTS
-- form, and the DROP statements below only name the *legacy* policies —
-- the new ones (contacts_select, …) would error with 42710 "policy
-- already exists" on a second run. 017 owns every policy on these tables
-- (no later migration adds others), so drop them all first, then the
-- CREATEs below re-establish the full set.
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname, tablename
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = ANY (ARRAY[
        'contacts', 'tags', 'custom_fields', 'contact_notes',
        'conversations', 'whatsapp_config', 'message_templates',
        'pipelines', 'deals', 'broadcasts', 'automations',
        'automation_logs', 'flows', 'flow_runs', 'contact_tags',
        'contact_custom_values', 'messages', 'pipeline_stages',
        'broadcast_recipients', 'automation_steps', 'flow_nodes',
        'flow_run_events', 'message_reactions', 'profiles',
        'accounts', 'account_invitations'
      ])
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, pol.tablename);
  END LOOP;
END $$;

-- ---- contacts ---------------------------------------------------
DROP POLICY IF EXISTS "Users can manage own contacts" ON contacts;
CREATE POLICY contacts_select ON contacts FOR SELECT USING (is_account_member(account_id));
CREATE POLICY contacts_insert ON contacts FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY contacts_update ON contacts FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY contacts_delete ON contacts FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- tags (settings-class) -------------------------------------
DROP POLICY IF EXISTS "Users can manage own tags" ON tags;
CREATE POLICY tags_select ON tags FOR SELECT USING (is_account_member(account_id));
CREATE POLICY tags_insert ON tags FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY tags_update ON tags FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY tags_delete ON tags FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ---- custom_fields (settings-class) ----------------------------
DROP POLICY IF EXISTS "Users can manage own custom fields" ON custom_fields;
CREATE POLICY custom_fields_select ON custom_fields FOR SELECT USING (is_account_member(account_id));
CREATE POLICY custom_fields_insert ON custom_fields FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY custom_fields_update ON custom_fields FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY custom_fields_delete ON custom_fields FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ---- contact_notes ---------------------------------------------
DROP POLICY IF EXISTS "Users can manage own notes" ON contact_notes;
CREATE POLICY contact_notes_select ON contact_notes FOR SELECT USING (is_account_member(account_id));
CREATE POLICY contact_notes_insert ON contact_notes FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY contact_notes_update ON contact_notes FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY contact_notes_delete ON contact_notes FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- conversations ---------------------------------------------
DROP POLICY IF EXISTS "Users can manage own conversations" ON conversations;
CREATE POLICY conversations_select ON conversations FOR SELECT USING (is_account_member(account_id));
CREATE POLICY conversations_insert ON conversations FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY conversations_update ON conversations FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY conversations_delete ON conversations FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- whatsapp_config (settings-class) --------------------------
DROP POLICY IF EXISTS "Users can manage own config" ON whatsapp_config;
CREATE POLICY whatsapp_config_select ON whatsapp_config FOR SELECT USING (is_account_member(account_id));
CREATE POLICY whatsapp_config_insert ON whatsapp_config FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY whatsapp_config_update ON whatsapp_config FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY whatsapp_config_delete ON whatsapp_config FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ---- message_templates (settings-class) ------------------------
DROP POLICY IF EXISTS "Users can manage own templates" ON message_templates;
CREATE POLICY message_templates_select ON message_templates FOR SELECT USING (is_account_member(account_id));
CREATE POLICY message_templates_insert ON message_templates FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY message_templates_update ON message_templates FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY message_templates_delete ON message_templates FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ---- pipelines (settings-class) --------------------------------
DROP POLICY IF EXISTS "Users can manage own pipelines" ON pipelines;
CREATE POLICY pipelines_select ON pipelines FOR SELECT USING (is_account_member(account_id));
CREATE POLICY pipelines_insert ON pipelines FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY pipelines_update ON pipelines FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY pipelines_delete ON pipelines FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ---- deals ------------------------------------------------------
DROP POLICY IF EXISTS "Users can manage own deals" ON deals;
CREATE POLICY deals_select ON deals FOR SELECT USING (is_account_member(account_id));
CREATE POLICY deals_insert ON deals FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY deals_update ON deals FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY deals_delete ON deals FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- broadcasts -------------------------------------------------
DROP POLICY IF EXISTS "Users can manage own broadcasts" ON broadcasts;
CREATE POLICY broadcasts_select ON broadcasts FOR SELECT USING (is_account_member(account_id));
CREATE POLICY broadcasts_insert ON broadcasts FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY broadcasts_update ON broadcasts FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY broadcasts_delete ON broadcasts FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- automations ------------------------------------------------
DROP POLICY IF EXISTS "Users can manage own automations" ON automations;
CREATE POLICY automations_select ON automations FOR SELECT USING (is_account_member(account_id));
CREATE POLICY automations_insert ON automations FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY automations_update ON automations FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY automations_delete ON automations FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- automation_logs -------------------------------------------
DROP POLICY IF EXISTS "Users can view own automation logs" ON automation_logs;
CREATE POLICY automation_logs_select ON automation_logs FOR SELECT USING (is_account_member(account_id));
-- Service role inserts logs; no INSERT/UPDATE/DELETE policy for clients.

-- ---- automation_pending_executions -----------------------------
-- Service-role only (no client policies). Account_id is on the row
-- for consistency and so the cron can route account-scoped queries.

-- ---- flows ------------------------------------------------------
DROP POLICY IF EXISTS "Users can manage own flows" ON flows;
CREATE POLICY flows_select ON flows FOR SELECT USING (is_account_member(account_id));
CREATE POLICY flows_insert ON flows FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY flows_update ON flows FOR UPDATE USING (is_account_member(account_id, 'agent'));
CREATE POLICY flows_delete ON flows FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- flow_runs --------------------------------------------------
DROP POLICY IF EXISTS "Users see own flow runs" ON flow_runs;
CREATE POLICY flow_runs_select ON flow_runs FOR SELECT USING (is_account_member(account_id));
-- Service-role driven; no client INSERT/UPDATE/DELETE.

-- ============================================================
-- RLS REWRITE — CHILD TABLES (parent-join semantics)
-- ============================================================

-- ---- contact_tags ----------------------------------------------
DROP POLICY IF EXISTS "Users can manage contact tags" ON contact_tags;
CREATE POLICY contact_tags_select ON contact_tags FOR SELECT USING (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_tags.contact_id AND is_account_member(c.account_id))
);
CREATE POLICY contact_tags_modify ON contact_tags FOR ALL USING (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_tags.contact_id AND is_account_member(c.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_tags.contact_id AND is_account_member(c.account_id, 'agent'))
);

-- ---- contact_custom_values -------------------------------------
DROP POLICY IF EXISTS "Users can manage custom values" ON contact_custom_values;
CREATE POLICY contact_custom_values_select ON contact_custom_values FOR SELECT USING (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_custom_values.contact_id AND is_account_member(c.account_id))
);
CREATE POLICY contact_custom_values_modify ON contact_custom_values FOR ALL USING (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_custom_values.contact_id AND is_account_member(c.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_custom_values.contact_id AND is_account_member(c.account_id, 'agent'))
);

-- ---- messages --------------------------------------------------
DROP POLICY IF EXISTS "Users can view own messages" ON messages;
DROP POLICY IF EXISTS "Service role can insert messages" ON messages;
CREATE POLICY messages_select ON messages FOR SELECT USING (
  EXISTS (SELECT 1 FROM conversations c WHERE c.id = messages.conversation_id AND is_account_member(c.account_id))
);
CREATE POLICY messages_modify ON messages FOR ALL USING (
  EXISTS (SELECT 1 FROM conversations c WHERE c.id = messages.conversation_id AND is_account_member(c.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM conversations c WHERE c.id = messages.conversation_id AND is_account_member(c.account_id, 'agent'))
);
-- Service-role webhook inserts (Meta deliveries) bypass RLS as before.

-- ---- pipeline_stages -------------------------------------------
DROP POLICY IF EXISTS "Users can manage pipeline stages" ON pipeline_stages;
CREATE POLICY pipeline_stages_select ON pipeline_stages FOR SELECT USING (
  EXISTS (SELECT 1 FROM pipelines p WHERE p.id = pipeline_stages.pipeline_id AND is_account_member(p.account_id))
);
CREATE POLICY pipeline_stages_modify ON pipeline_stages FOR ALL USING (
  EXISTS (SELECT 1 FROM pipelines p WHERE p.id = pipeline_stages.pipeline_id AND is_account_member(p.account_id, 'admin'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM pipelines p WHERE p.id = pipeline_stages.pipeline_id AND is_account_member(p.account_id, 'admin'))
);

-- ---- broadcast_recipients --------------------------------------
DROP POLICY IF EXISTS "Users can manage broadcast recipients" ON broadcast_recipients;
CREATE POLICY broadcast_recipients_select ON broadcast_recipients FOR SELECT USING (
  EXISTS (SELECT 1 FROM broadcasts b WHERE b.id = broadcast_recipients.broadcast_id AND is_account_member(b.account_id))
);
CREATE POLICY broadcast_recipients_modify ON broadcast_recipients FOR ALL USING (
  EXISTS (SELECT 1 FROM broadcasts b WHERE b.id = broadcast_recipients.broadcast_id AND is_account_member(b.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM broadcasts b WHERE b.id = broadcast_recipients.broadcast_id AND is_account_member(b.account_id, 'agent'))
);

-- ---- automation_steps ------------------------------------------
DROP POLICY IF EXISTS "Users can manage steps of own automations" ON automation_steps;
CREATE POLICY automation_steps_select ON automation_steps FOR SELECT USING (
  EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_steps.automation_id AND is_account_member(a.account_id))
);
CREATE POLICY automation_steps_modify ON automation_steps FOR ALL USING (
  EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_steps.automation_id AND is_account_member(a.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_steps.automation_id AND is_account_member(a.account_id, 'agent'))
);

-- ---- flow_nodes ------------------------------------------------
DROP POLICY IF EXISTS "Users manage nodes on their flows" ON flow_nodes;
CREATE POLICY flow_nodes_select ON flow_nodes FOR SELECT USING (
  EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_nodes.flow_id AND is_account_member(f.account_id))
);
CREATE POLICY flow_nodes_modify ON flow_nodes FOR ALL USING (
  EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_nodes.flow_id AND is_account_member(f.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_nodes.flow_id AND is_account_member(f.account_id, 'agent'))
);

-- ---- flow_run_events -------------------------------------------
DROP POLICY IF EXISTS "Users see events on their runs" ON flow_run_events;
CREATE POLICY flow_run_events_select ON flow_run_events FOR SELECT USING (
  EXISTS (SELECT 1 FROM flow_runs r WHERE r.id = flow_run_events.flow_run_id AND is_account_member(r.account_id))
);

-- ---- message_reactions -----------------------------------------
DROP POLICY IF EXISTS "Users see reactions on their conversations" ON message_reactions;
DROP POLICY IF EXISTS "Users insert reactions on their conversations" ON message_reactions;
DROP POLICY IF EXISTS "Users delete their own agent reactions" ON message_reactions;
DROP POLICY IF EXISTS "Users update their own agent reactions" ON message_reactions;
CREATE POLICY message_reactions_select ON message_reactions FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id
      AND is_account_member(c.account_id)
  )
);
CREATE POLICY message_reactions_modify ON message_reactions FOR ALL USING (
  EXISTS (
    SELECT 1 FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id
      AND is_account_member(c.account_id, 'agent')
  )
) WITH CHECK (
  EXISTS (
    SELECT 1 FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id
      AND is_account_member(c.account_id, 'agent')
  )
);

-- ============================================================
-- RLS — PROFILES (revised)
--
-- A profile row is readable by every member of its account so the
-- Members tab can render. It is only writable by the row’s own
-- user (so an admin cannot edit a teammate’s name/avatar — that’s
-- the teammate’s own settings). Role changes happen via the
-- separate /api/account/members endpoint (admin-only, server-side).
-- ============================================================
DROP POLICY IF EXISTS "Users can view own profile" ON profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON profiles;
CREATE POLICY profiles_select ON profiles FOR SELECT
  USING (auth.uid() = user_id OR is_account_member(account_id));
CREATE POLICY profiles_update ON profiles FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
CREATE POLICY profiles_insert ON profiles FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- ============================================================
-- RLS — ACCOUNTS & ACCOUNT_INVITATIONS
--
-- accounts: members read; admins+ update; nobody inserts via
-- client (the signup trigger / redeem RPC own creation).
-- invitations: admins+ full control; everyone else has no
-- visibility. The /api/invitations/[token]/peek endpoint uses the
-- service role to look up by token_hash anonymously.
-- ============================================================
DROP POLICY IF EXISTS accounts_select ON accounts;
DROP POLICY IF EXISTS accounts_update ON accounts;
CREATE POLICY accounts_select ON accounts FOR SELECT
  USING (is_account_member(id));
CREATE POLICY accounts_update ON accounts FOR UPDATE
  USING (is_account_member(id, 'admin'))
  WITH CHECK (is_account_member(id, 'admin'));

DROP POLICY IF EXISTS account_invitations_select ON account_invitations;
DROP POLICY IF EXISTS account_invitations_modify ON account_invitations;
CREATE POLICY account_invitations_select ON account_invitations FOR SELECT
  USING (is_account_member(account_id, 'admin'));
CREATE POLICY account_invitations_modify ON account_invitations FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

-- ============================================================
-- SIGNUP TRIGGER — replace to also create a personal account
--
-- Every new auth.users row now produces:
--   - a fresh `accounts` row owned by them
--   - a `profiles` row linked to that account with role = ’owner’
--
-- The invite-redemption RPC (later PR) will reassign profile.account_id
-- to the inviter’s account and delete the orphan personal account if
-- it’s still empty.
-- ============================================================
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
DROP FUNCTION IF EXISTS public.handle_new_user();

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name TEXT;
  v_account_id UUID;
BEGIN
  v_full_name := COALESCE(NEW.raw_user_meta_data->>'full_name', '');

  INSERT INTO public.accounts (name, owner_user_id)
  VALUES (COALESCE(NULLIF(v_full_name, ''), NEW.email, 'My account'), NEW.id)
  RETURNING id INTO v_account_id;

  INSERT INTO public.profiles (user_id, full_name, email, account_id, account_role)
  VALUES (NEW.id, v_full_name, NEW.email, v_account_id, 'owner');

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to bootstrap account/profile for user %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.handle_new_user() OWNER TO postgres;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ############################################################
-- ##  018_account_member_rpcs.sql
-- ############################################################

-- ============================================================
-- 018_account_member_rpcs.sql — RPCs for member management
--
-- Why RPCs and not direct UPDATEs from the client
--
--   The `profiles_update` RLS policy from migration 017 only
--   allows a user to update their *own* profile row. That is
--   correct for self-service edits (name, avatar) but it would
--   block an admin from changing a teammate’s role or moving
--   a removed member to a fresh personal account.
--
--   These three SECURITY DEFINER functions are the supervised
--   escape hatches: they bypass RLS to do exactly the writes the
--   matching API route needs, but every function self-checks the
--   caller’s authority via `auth.uid()` first, so the privilege
--   bypass is scoped tightly.
--
-- Error contract
--
--   All functions raise Postgres exceptions with these SQLSTATEs:
--     42501 ("insufficient_privilege") — forbidden
--     22023 ("invalid_parameter_value") — bad input / 400
--   The `toErrorResponse` helper on the API side maps each to
--   the right HTTP status, with the RAISE message surfaced to
--   the caller.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- set_member_role(p_user_id, p_new_role)
--
-- Admin+ changes another member’s role within the caller’s
-- account. Cannot promote to / demote from ’owner’ (that is the
-- transfer endpoint). Cannot target self.
-- ============================================================
CREATE OR REPLACE FUNCTION public.set_member_role(
  p_user_id UUID,
  p_new_role account_role_enum
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  -- Caller must be authenticated.
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  -- Resolve caller’s account + role.
  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  -- Caller must be admin+.
  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher'
      USING ERRCODE = '42501';
  END IF;

  -- Can’t change own role via this endpoint.
  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot change your own role'
      USING ERRCODE = '22023';
  END IF;

  -- Resolve target.
  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  -- Target must be in caller’s account.
  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  -- Owner role changes go through transfer_account_ownership.
  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to demote an owner'
      USING ERRCODE = '22023';
  END IF;
  IF p_new_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to promote to owner'
      USING ERRCODE = '22023';
  END IF;

  UPDATE profiles
  SET account_role = p_new_role
  WHERE user_id = p_user_id;
END;
$$;

ALTER FUNCTION public.set_member_role(UUID, account_role_enum) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_member_role(UUID, account_role_enum) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_member_role(UUID, account_role_enum) TO authenticated;

-- ============================================================
-- remove_account_member(p_user_id)
--
-- Admin+ removes another member from the caller’s account. The
-- removed user is NOT deleted from auth.users — they keep their
-- login. Instead, a fresh personal account is created on the fly
-- and their profile is reassigned to it as ’owner’. This is the
-- mirror image of the signup trigger: the user effectively
-- "starts over" with an empty account, free to invite their own
-- teammates if they want.
--
-- Cannot target the owner. Cannot target self.
-- ============================================================
CREATE OR REPLACE FUNCTION public.remove_account_member(
  p_user_id UUID
) RETURNS UUID  -- the new personal account id
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_name TEXT;
  v_target_email TEXT;
  v_new_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot remove yourself; transfer ownership or leave the account instead'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role, full_name, email
  INTO v_target_account_id, v_target_role, v_target_name, v_target_email
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Cannot remove the account owner; transfer ownership first'
      USING ERRCODE = '22023';
  END IF;

  -- Spin up a fresh personal account for the removed user. Mirror
  -- of handle_new_user’s logic — keep them whole, just relocated.
  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_target_name, ''), v_target_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner'
  WHERE user_id = p_user_id;

  RETURN v_new_account_id;
END;
$$;

ALTER FUNCTION public.remove_account_member(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.remove_account_member(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remove_account_member(UUID) TO authenticated;

-- ============================================================
-- transfer_account_ownership(p_new_owner_user_id)
--
-- Owner only. Atomically:
--   - demotes the current owner to ’admin’
--   - promotes the target to ’owner’
--   - updates accounts.owner_user_id
--
-- Both writes happen in the same statement-level transaction.
-- ============================================================
CREATE OR REPLACE FUNCTION public.transfer_account_ownership(
  p_new_owner_user_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'Only the account owner can transfer ownership'
      USING ERRCODE = '42501';
  END IF;

  IF p_new_owner_user_id = auth.uid() THEN
    RAISE EXCEPTION 'You are already the owner'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_new_owner_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  -- Demote current owner first so the temporary state where the
  -- account has zero owners is never visible — both writes happen
  -- in the same function transaction.
  UPDATE profiles SET account_role = 'admin'
  WHERE user_id = auth.uid();

  UPDATE profiles SET account_role = 'owner'
  WHERE user_id = p_new_owner_user_id;

  UPDATE accounts SET owner_user_id = p_new_owner_user_id
  WHERE id = v_caller_account_id;
END;
$$;

ALTER FUNCTION public.transfer_account_ownership(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.transfer_account_ownership(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.transfer_account_ownership(UUID) TO authenticated;

-- ############################################################
-- ##  019_invitation_rpcs.sql
-- ############################################################

-- ============================================================
-- 019_invitation_rpcs.sql — peek + redeem invitation RPCs
--
-- The third and last server-side migration in the multi-user
-- accounts series. Both functions are SECURITY DEFINER for the
-- same reason as the member RPCs in 018: the writes they need to
-- do (or, for peek, the reads) cross RLS boundaries that the
-- regular client policies (correctly) deny.
--
-- peek_invitation   — anonymous read. The /join/<token> page
--   calls this to render "You’re being invited to <Account> as
--   <Role>" before the visitor signs in. Returns a uniform
--   `{ ok, reason?, account_name?, role?, expires_at? }` JSON
--   so the API route doesn’t have to interpret error rows.
--
-- redeem_invitation — authenticated. Atomically moves the caller
--   from their just-created personal account to the inviter’s
--   account, cleans up the orphan personal account, and stamps
--   the invitation accepted. Refuses if the caller’s current
--   account holds any domain data (to avoid silent data loss).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- peek_invitation(p_token_hash text)
--
-- Anonymous read by token hash. The plaintext token never
-- reaches the DB; the route handler hashes it first.
--
-- Returns a JSON object with one of two shapes:
--   { "ok": true,  "account_name": "...", "role": "...",
--     "expires_at": "2026-..." }
--   { "ok": false, "reason": "not_found" | "expired" | "used" }
--
-- We could collapse all three failure cases to "not_found" to
-- harden against enumeration, but the join page needs the
-- distinction for UX ("This invite has expired — ask <name>
-- for a new one"). Tokens carry 256 bits of entropy, so the
-- enumeration risk is theoretical; rate-limiting the route on
-- the IP layer adds belt-and-braces.
-- ============================================================
CREATE OR REPLACE FUNCTION public.peek_invitation(
  p_token_hash TEXT
) RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv account_invitations%ROWTYPE;
  v_account_name TEXT;
BEGIN
  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash;

  IF NOT FOUND THEN
    RETURN json_build_object('ok', false, 'reason', 'not_found');
  END IF;

  IF v_inv.accepted_at IS NOT NULL THEN
    RETURN json_build_object('ok', false, 'reason', 'used');
  END IF;

  IF v_inv.expires_at <= NOW() THEN
    RETURN json_build_object('ok', false, 'reason', 'expired');
  END IF;

  SELECT name INTO v_account_name
  FROM accounts
  WHERE id = v_inv.account_id;

  RETURN json_build_object(
    'ok', true,
    'account_name', v_account_name,
    'role', v_inv.role,
    'expires_at', v_inv.expires_at
  );
END;
$$;

ALTER FUNCTION public.peek_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.peek_invitation(TEXT) FROM PUBLIC;
-- `anon` so the /join/<token> page can call this before the user
-- signs in; `authenticated` so the same page works when already
-- signed in (e.g. existing user clicks a forwarded link).
GRANT EXECUTE ON FUNCTION public.peek_invitation(TEXT) TO anon, authenticated;

-- ============================================================
-- redeem_invitation(p_token_hash text)
--
-- Authenticated. The caller’s auth.uid() is used both to scope
-- the move ("which profile am I editing?") and as the safety
-- check ("do you have any data we’d lose?").
--
-- Refusal codes (SQLSTATE):
--   22023 — invite invalid (not_found / used / expired)
--   42501 — caller not authenticated
--   23505 — caller’s account has data (would be lost by joining)
--           NOTE: we reuse Postgres’s "unique_violation" code here
--           rather than invent a custom SQLSTATE because there’s
--           no proper standard SQLSTATE for "conflict"; the route
--           handler maps it to HTTP 409.
--
-- Order of operations
--   1. Lock the invite row (FOR UPDATE) so two concurrent redeems
--      of the same token can’t both succeed.
--   2. Read caller’s current account_id.
--   3. Verify caller is the sole owner of their current account
--      AND that the account has zero domain rows. (If the caller
--      already joined someone else’s account once, their
--      profile.account_id points there, not to a personal account
--      they own — that case fails the "is owner" check and
--      surfaces as 23505.)
--   4. Move profile.account_id + account_role to invite’s.
--   5. Mark invitation accepted (token_hash stays, so the same
--      token can’t be re-used).
--   6. Delete the old personal account. The ON DELETE CASCADE on
--      `accounts(id) ← profiles.account_id` would normally try to
--      delete the caller’s profile too, but step 4 already moved
--      them to the new account, so the cascade is a no-op.
-- ============================================================
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID  -- the joined account_id
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  -- Caller’s current account + its owner.
  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id;

  IF v_old_account_id IS NULL THEN
    -- Defensive — every authenticated user has a profile post-017.
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  -- Edge case: the inviter sent themselves a link, or the
  -- caller is somehow already in the inviter’s account.
  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  -- Safety: the caller must be the SOLE OWNER of their current
  -- account (i.e. their fresh personal account from signup or a
  -- prior removal). Any other state means they’re either:
  --   - a member of another shared account (joining a second
  --     would silently orphan their access to the first), or
  --   - the owner of an account with teammates (they’d abandon
  --     their team to join the inviter’s).
  -- Either way, the safe answer is "make a different login".
  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Belt: even if they own their account, refuse if it has any
  -- domain data — joining would orphan their contacts, deals,
  -- broadcasts, automations, flows, templates, etc.
  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Move the profile first so the cascade-on-delete of the old
  -- account doesn’t try to nuke this user’s profile too.
  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  -- Clean up the orphan personal account. Empty by the checks
  -- above, so this is purely housekeeping — no cascades fire
  -- because no other rows reference it.
  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;

-- ############################################################
-- ##  020_account_sharing_followups.sql
-- ############################################################

-- ============================================================
-- 020_account_sharing_followups.sql — review-board fixes for
-- the multi-user accounts series (#167-#177).
--
-- Two concerns this migration addresses:
--
--   1. Engine dispatch indexes — the per-inbound automations and
--      flows lookups now scope by `account_id + trigger_type/status
--      + is_active/status=’active’`. The pre-017 partial indexes
--      (`idx_automations_active_trigger`, no flows equivalent) were
--      account-blind. For shared accounts with 100+ teammates each
--      authoring rules, the planner ends up post-filtering by
--      account_id. Composite partial indexes drop the post-filter
--      cost to zero on the hot path.
--
--   2. Flow-media storage scoping — migration 016 created the
--      `flow-media` bucket with per-user RLS policies keyed on
--      `auth.uid() = path[0]`. After the multi-user move, flows
--      are account-scoped but the storage paths remained user-
--      scoped: an agent who left the account would orphan every
--      flow node referencing media they had uploaded. This
--      migration switches the write policies to account-scoped
--      paths (`account-<account_id>/...`) while leaving the
--      legacy `<auth.uid()>/...` paths writable by their original
--      uploader for backward compatibility. The bucket is public,
--      so reads are unchanged.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- COMPOSITE INDEXES — engine dispatch hot path
-- ============================================================

-- `runAutomationsForTrigger` queries
--   automations WHERE account_id = X AND trigger_type = Y AND is_active = TRUE
-- Migration 006 added a partial index on (trigger_type) WHERE is_active.
-- Composite + partial index lets the planner answer all three predicates
-- from one index lookup. The existing partial index can stay as belt-and-
-- braces for any code path that filters only by trigger_type.
CREATE INDEX IF NOT EXISTS idx_automations_account_active_trigger
  ON automations(account_id, trigger_type)
  WHERE is_active = TRUE;

-- `findEntryFlow` queries
--   flows WHERE account_id = X AND status = ’active’
-- Migration 017 only added `idx_flows_account`; this partial composite
-- is tuned for the engine’s lookup and skips archived/draft rows.
CREATE INDEX IF NOT EXISTS idx_flows_account_active
  ON flows(account_id)
  WHERE status = 'active';

-- ============================================================
-- FLOW-MEDIA STORAGE — account-scoped writes
--
-- New path convention: `account-<uuid>/<timestamp>-<base>.<ext>`
-- Legacy path convention: `<uuid>/<timestamp>-<base>.<ext>` (where
-- the uuid is auth.uid() — preserved for back-compat).
--
-- Reads stay public (the bucket is public so Meta can fetch media
-- URLs without credentials). Only the write policies change.
--
-- Drop existing per-user policies and replace with account-aware
-- ones that accept either path convention.
-- ============================================================
DROP POLICY IF EXISTS "Users can upload their own flow media" ON storage.objects;
DROP POLICY IF EXISTS "Users can update their own flow media" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete their own flow media" ON storage.objects;

DROP POLICY IF EXISTS "Members can upload flow media" ON storage.objects;
CREATE POLICY "Members can upload flow media"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'flow-media'
    AND (
      -- New: any account member uploading under their account’s folder.
      -- `’account-’ || account_id` is how we namespace the folder, so
      -- two accounts that happen to be in the same Supabase project
      -- can never accidentally collide.
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid()
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      -- Legacy: the original uploader keeps write access to files they
      -- already uploaded under the pre-020 path convention.
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can update flow media" ON storage.objects;
CREATE POLICY "Members can update flow media"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid()
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can delete flow media" ON storage.objects;
CREATE POLICY "Members can delete flow media"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid()
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

-- Public read policy from 016 stays as-is; reads cross both path
-- conventions without modification.

-- ############################################################
-- ##  021_account_default_currency.sql
-- ############################################################

-- ============================================================
-- 021_account_default_currency
--
-- Make the default deal currency configurable per account.
--
-- Before this, the app hardcoded USD everywhere — deal-value
-- formatters, the new-deal form, and automation-created deals all
-- assumed USD. wacrm is self-hostable and used globally, so a fixed
-- USD default made deal tracking unhelpful for non-US businesses
-- (issue #218).
--
-- We add a single `default_currency` column to `accounts`. New deals
-- and all aggregated totals (pipeline/dashboard) format in this
-- currency; existing deals keep their own saved `deals.currency`.
-- We enforce one currency per account (no FX conversion) — the
-- issue’s recommended first pass.
--
-- RLS: no change needed. The existing `accounts_update` policy
-- (017) already restricts writes to admins+, which is exactly who
-- should change an account-wide setting.
-- ============================================================

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS default_currency TEXT NOT NULL DEFAULT 'USD';

-- Keep the value an ISO-4217-shaped 3-letter uppercase code without
-- pinning to a fixed enum — forks can use any currency Intl supports.
ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_default_currency_format;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_default_currency_format
  CHECK (default_currency ~ '^[A-Z]{3}$');

-- ############################################################
-- ##  022_contact_phone_dedup.sql
-- ############################################################

-- ============================================================
-- 022_contact_phone_dedup
--
-- Prevent the same phone number from becoming multiple contacts
-- within one account (issue #212).
--
-- Until now `contacts.phone` had only a non-unique index, phone was
-- stored un-normalized ("+1 555-123-4567" vs "15551234567" are
-- distinct strings), and only the WhatsApp webhook de-duped. Manual
-- create and CSV import inserted freely, fragmenting conversations,
-- deals, and tags across duplicate rows.
--
-- This migration, in order:
--   1. adds a generated `phone_normalized` column (digits-only,
--      mirroring the app’s normalizePhone) that can never drift;
--   2. merges existing duplicates into the oldest row, re-pointing
--      all child records first so nothing is lost;
--   3. adds a UNIQUE index on (account_id, phone_normalized) — the
--      authoritative guarantee that covers every write path.
--
-- Idempotent. **No data loss** — duplicate rows are merged, not
-- dropped: child rows (conversations, messages, deals, notes, tags,
-- custom values, broadcast recipients, automation/flow records) are
-- re-pointed to the surviving (oldest) contact before deletion.
-- ============================================================

-- 1) Normalized phone — STORED generated column, kept in lockstep
--    with `phone` by Postgres. Matches normalizePhone()
--    (src/lib/whatsapp/phone-utils.ts): strip every non-digit.
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS phone_normalized TEXT
  GENERATED ALWAYS AS (regexp_replace(phone, '\D', '', 'g')) STORED;

-- 2) One-time (re-runnable) merge of existing duplicates.
--    SECURITY DEFINER so it can re-point rows across tables
--    regardless of the caller’s RLS; it only ever collapses exact
--    normalized duplicates within the same account.
CREATE OR REPLACE FUNCTION public.merge_duplicate_contacts()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_group   RECORD;
  v_survivor UUID;
  v_losers   UUID[];
  v_merged   INTEGER := 0;
BEGIN
  FOR v_group IN
    SELECT account_id,
           phone_normalized,
           array_agg(id ORDER BY created_at ASC, id ASC) AS ids
    FROM contacts
    WHERE phone_normalized <> ''
    GROUP BY account_id, phone_normalized
    HAVING count(*) > 1
  LOOP
    v_survivor := v_group.ids[1];
    v_losers   := v_group.ids[2:array_length(v_group.ids, 1)];

    -- Plain re-point: these tables have no contact-scoped unique
    -- constraint. `conversations` is ON DELETE CASCADE, so this
    -- re-point is what saves its rows (and their messages) from
    -- being deleted with the loser contact.
    UPDATE conversations                 SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
    UPDATE contact_notes                 SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
    UPDATE deals                         SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
    UPDATE broadcast_recipients          SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
    UPDATE automation_logs               SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
    UPDATE automation_pending_executions SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);

    -- Conflict-guarded re-point for UNIQUE(contact_id, tag_id):
    -- move only tags the survivor doesn’t already have, drop the rest.
    UPDATE contact_tags ct SET contact_id = v_survivor
      WHERE ct.contact_id = ANY(v_losers)
        AND NOT EXISTS (
          SELECT 1 FROM contact_tags s
          WHERE s.contact_id = v_survivor AND s.tag_id = ct.tag_id
        );
    DELETE FROM contact_tags WHERE contact_id = ANY(v_losers);

    -- Same guard for UNIQUE(contact_id, custom_field_id). Survivor’s
    -- own value wins on conflict.
    UPDATE contact_custom_values cv SET contact_id = v_survivor
      WHERE cv.contact_id = ANY(v_losers)
        AND NOT EXISTS (
          SELECT 1 FROM contact_custom_values s
          WHERE s.contact_id = v_survivor AND s.custom_field_id = cv.custom_field_id
        );
    DELETE FROM contact_custom_values WHERE contact_id = ANY(v_losers);

    -- flow_runs has a partial UNIQUE on active runs per contact.
    -- Re-point only NON-active runs (exempt from the partial index)
    -- to preserve history; any active loser run is left to be
    -- NULLed by its FK’s ON DELETE SET NULL when the loser is
    -- removed below — avoids colliding with the survivor’s active run.
    UPDATE flow_runs SET contact_id = v_survivor
      WHERE contact_id = ANY(v_losers) AND status <> 'active';

    DELETE FROM contacts WHERE id = ANY(v_losers);

    v_merged := v_merged + COALESCE(array_length(v_losers, 1), 0);
  END LOOP;

  RETURN v_merged;
END;
$$;

ALTER FUNCTION public.merge_duplicate_contacts() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.merge_duplicate_contacts() FROM PUBLIC;

-- Collapse whatever duplicates exist right now.
SELECT public.merge_duplicate_contacts();

-- 3) Authoritative guarantee. Partial index defends against any
--    empty normalized value (phone is NOT NULL, but belt-and-braces).
CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_account_phone_normalized
  ON contacts (account_id, phone_normalized)
  WHERE phone_normalized <> '';

-- ############################################################
-- ##  023_chat_media.sql
-- ############################################################

-- ============================================================
-- 023_chat_media.sql
--
-- Adds the `chat-media` Supabase Storage bucket used when an agent
-- sends a photo / video / document / voice note from the inbox
-- composer (issue #213). Today media can only be RECEIVED from
-- customers or sent via the Flows `send_media` node — never typed
-- and sent live in a 1:1 thread.
--
-- Mirrors the `flow-media` bucket (migration 016) and its
-- account-scoped storage RLS (migration 020), with two differences:
--
--   1. A separate bucket so chat attachments and flow-builder media
--      stay conceptually distinct (and so a future per-bucket size /
--      retention policy can diverge without touching flows).
--
--   2. The allowed MIME list adds the audio types Meta accepts for
--      outbound voice notes — audio/ogg (Opus), audio/mpeg, audio/aac,
--      audio/mp4, audio/amr. Browser recordings (WebM/Opus) are
--      transcoded to audio/ogg BEFORE upload, so WebM never lands
--      here and isn’t allow-listed.
--
-- Path convention (same as flow-media post-020):
--   chat-media/account-<account_id>/<timestamp>-<basename>.<ext>
-- The bucket is public so Meta can fetch the URL without auth; writes
-- are scoped to account members via the path’s first segment.
--
-- Size limit 16 MB — Meta’s tightest universal cap (video). Documents
-- can technically be 100 MB on Meta, but we hold the universal cap to
-- match flow-media and keep one limit to reason about.
--
-- Idempotent — safe to re-run.
-- ============================================================

-- ============================================================
-- 1. chat-media storage bucket
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'chat-media',
  'chat-media',
  TRUE,
  16777216, -- 16 MB (Meta video cap; documents/images/audio fit under this)
  ARRAY[
    -- Images
    'image/png', 'image/jpeg', 'image/webp',
    -- Videos
    'video/mp4', 'video/3gpp',
    -- Documents
    'application/pdf',
    'application/vnd.ms-powerpoint',
    'application/msword',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain',
    -- Audio (voice notes) — only Meta-accepted outbound types. Browser
    -- WebM/Opus is transcoded to audio/ogg before upload.
    'audio/ogg',
    'audio/mpeg',
    'audio/aac',
    'audio/mp4',
    'audio/amr'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ============================================================
-- 2. Storage RLS — account-scoped writes, public reads
--
-- Same predicate shape as migration 020’s flow-media policies:
-- writes are allowed when the path’s first segment is
-- `account-<account_id>` for an account the caller belongs to.
-- Reads are public (the bucket is public so Meta can fetch links).
--
-- Drop-then-create (Postgres has no CREATE POLICY IF NOT EXISTS).
-- ============================================================
DROP POLICY IF EXISTS "Chat media is publicly readable" ON storage.objects;
CREATE POLICY "Chat media is publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'chat-media');

DROP POLICY IF EXISTS "Members can upload chat media" ON storage.objects;
CREATE POLICY "Members can upload chat media"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can update chat media" ON storage.objects;
CREATE POLICY "Members can update chat media"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can delete chat media" ON storage.objects;
CREATE POLICY "Members can delete chat media"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

-- ############################################################
-- ##  024_member_presence.sql
-- ############################################################

-- ============================================================
-- 024_member_presence.sql — team member presence (online / away)
--
-- Adds a lightweight presence layer so the Team members roster (and
-- the inbox Assign dropdown) can show who is actively using the
-- dashboard, idle, or gone. Implements wacrm#269.
--
-- Design
--
--   The active client heartbeats its own row through the
--   `touch_presence` RPC roughly every 30s, storing only ’online’
--   or ’away’. "Offline" is NOT stored — viewers derive it from
--   staleness (`now() - last_seen_at` beyond a threshold), so a
--   closed tab / logout resolves to offline automatically without
--   relying on an unreliable unload write.
--
--   A dedicated table keeps the high-write heartbeat off the
--   otherwise-stable `profiles` row and scopes Realtime cleanly.
--
-- Visibility
--
--   Any account member can read presence for their account — the
--   same visibility as the read-only roster (`is_account_member`).
--   Writes go ONLY through the SECURITY DEFINER RPC, which derives
--   the account from the caller’s profile (never client-supplied).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ---- table -------------------------------------------------
CREATE TABLE IF NOT EXISTS member_presence (
  user_id      UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online', 'away')),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS member_presence_account_idx
  ON member_presence(account_id);

-- ---- RLS ---------------------------------------------------
ALTER TABLE member_presence ENABLE ROW LEVEL SECURITY;

-- Account members may read every presence row for their account.
-- No client INSERT/UPDATE/DELETE policy exists: all writes flow
-- through touch_presence() below.
DROP POLICY IF EXISTS member_presence_select ON member_presence;
CREATE POLICY member_presence_select ON member_presence FOR SELECT
  USING (is_account_member(account_id));

-- ---- heartbeat RPC -----------------------------------------
-- Upserts the caller’s presence row. SECURITY DEFINER so it can
-- write despite the absence of a client write policy; the account
-- is resolved from the caller’s own profile, so a client can never
-- spoof which account it appears in.
CREATE OR REPLACE FUNCTION public.touch_presence(
  p_status TEXT DEFAULT 'online'
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF p_status NOT IN ('online', 'away') THEN
    RAISE EXCEPTION 'Invalid presence status: %', p_status
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id INTO v_account_id
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_account_id IS NULL THEN
    RAISE EXCEPTION 'No account for caller' USING ERRCODE = '22023';
  END IF;

  INSERT INTO member_presence (user_id, account_id, status, last_seen_at)
  VALUES (auth.uid(), v_account_id, p_status, now())
  ON CONFLICT (user_id) DO UPDATE
    SET status       = excluded.status,
        last_seen_at = now(),
        account_id   = excluded.account_id;
END;
$$;

-- ---- realtime ----------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'member_presence'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE member_presence;
  END IF;
END $$;

-- ############################################################
-- ##  025_filter_contacts_by_tags.sql
-- ############################################################

-- ============================================================
-- 025_filter_contacts_by_tags.sql — server-side tag filter
--
-- Why an RPC
--
--   The Contacts page filters by tag by resolving the selected
--   tags to contact ids and paging the result. Doing that on the
--   client (SELECT contact_id FROM contact_tags WHERE tag_id IN …,
--   then .in(’id’, ids) on contacts) hits two PostgREST limits for
--   accounts where a tag covers many contacts:
--     - the unbounded contact_tags select is silently capped
--       (~1000 rows), dropping contacts from the filter, and
--     - the follow-up .in(’id’, ids) pushes every matching id into
--       one IN-clause (the ~1000-value cap the broadcast sender
--       already pages around) and bloats the request URL.
--
--   Both break the total count and pagination. This function does
--   the join, de-duplication (OR across tags), ordering, windowed
--   total count, and LIMIT/OFFSET in one query so the result is
--   always complete and correctly counted.
--
-- Security
--
--   SECURITY INVOKER (the default): the function runs as the
--   caller, so the existing RLS on `contacts` and `contact_tags`
--   (account membership, migration 017) scopes the result to the
--   caller’s account. No privilege bypass — unlike the SECURITY
--   DEFINER member RPCs in 018/019.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE OR REPLACE FUNCTION public.filter_contacts_by_tags(
  p_tag_ids UUID[],
  p_search TEXT DEFAULT NULL,
  p_limit INT DEFAULT 25,
  p_offset INT DEFAULT 0
)
RETURNS TABLE (contact contacts, total_count BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH matched AS (
    -- Distinct contacts having ANY of the selected tags (OR),
    -- narrowed by the same name/phone/email search as the list.
    SELECT DISTINCT c.id, c.created_at
    FROM contacts c
    JOIN contact_tags ct ON ct.contact_id = c.id
    WHERE ct.tag_id = ANY(p_tag_ids)
      AND (
        p_search IS NULL
        OR c.name ILIKE '%' || p_search || '%'
        OR c.phone ILIKE '%' || p_search || '%'
        OR c.email ILIKE '%' || p_search || '%'
      )
  ),
  page AS (
    -- count(*) OVER() is evaluated before LIMIT, so it is the full
    -- match total regardless of the page being returned.
    SELECT id, count(*) OVER() AS total_count
    FROM matched
    ORDER BY created_at DESC, id
    LIMIT p_limit OFFSET p_offset
  )
  SELECT c AS contact, page.total_count
  FROM page
  JOIN contacts c ON c.id = page.id
  ORDER BY c.created_at DESC, c.id;
$$;

ALTER FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT) TO authenticated;

-- ############################################################
-- ##  026_api_keys.sql
-- ############################################################

-- ============================================================
-- 026_api_keys.sql — Public API credentials (groundwork)
--
-- Adds the `api_keys` table backing the public REST API
-- (`/api/v1/*`). A key authenticates a *machine* caller (a script,
-- an n8n/Zapier-style automation, a cron) against one account, the
-- same way the cookie session authenticates a *human* in the
-- dashboard.
--
-- Design notes
--   - Account-scoped, never user-scoped. A key belongs to the
--     account; `created_by` only records who minted it (audit), and
--     is ON DELETE SET NULL so removing a teammate doesn’t cascade-
--     delete the keys their automations still depend on.
--   - We store only the SHA-256 *hash* of the key, never plaintext.
--     A leaked DB snapshot (backup, log, support export) therefore
--     can’t be replayed against the API — the caller would need the
--     original key, which is returned exactly once at creation. Same
--     pattern as `account_invitations.token_hash` (migration 017/019).
--   - `key_prefix` is a short, non-secret display string
--     (`wacrm_live_a1b2c3d4`) so the dashboard can show "which key
--     is this" in a list without ever resurfacing the secret.
--   - Authorization is by `scopes[]` (scopes-only model), resolved
--     in the application layer (`src/lib/api-keys/scopes.ts`). The
--     DB doesn’t constrain the scope vocabulary — a future scope is
--     a code change, not a migration.
--
-- RLS
--   `api_keys` is a settings-class table: any member may *read* the
--   roster of keys for their account; only admin+ may create/revoke
--   (mirrors the `tags` / `custom_fields` policies in 017). The
--   public-API auth path itself reads keys with the service-role
--   client (RLS-bypassing) because an API caller has no Supabase
--   session and therefore no `auth.uid()` for a policy to match.
--
-- Idempotent — safe to run multiple times. Table uses IF NOT
-- EXISTS; policies are dropped before recreate (Postgres has no
-- CREATE POLICY IF NOT EXISTS).
-- ============================================================

CREATE TABLE IF NOT EXISTS api_keys (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  name         text NOT NULL,
  key_prefix   text NOT NULL,             -- display only, e.g. "wacrm_live_a1b2c3d4"
  key_hash     text NOT NULL UNIQUE,      -- SHA-256 hex of the full plaintext key
  scopes       text[] NOT NULL DEFAULT '{}',
  last_used_at timestamptz,
  expires_at   timestamptz,               -- NULL = never expires
  revoked_at   timestamptz,               -- NULL = active
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- account_id: every "list this account’s keys" query filters on it.
CREATE INDEX IF NOT EXISTS api_keys_account_id_idx ON api_keys (account_id);
-- key_hash: the hot path is the per-request auth lookup by hash. The
-- UNIQUE constraint already creates an index, but spell it out so the
-- intent (this is the lookup key) is documented and survives a future
-- drop of the UNIQUE constraint.
CREATE INDEX IF NOT EXISTS api_keys_key_hash_idx ON api_keys (key_hash);

ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;

-- SELECT: any member of the account (viewer+) can see the roster.
-- key_hash is in the table but the dashboard never selects it.
DROP POLICY IF EXISTS api_keys_select ON api_keys;
CREATE POLICY api_keys_select ON api_keys FOR SELECT
  USING (is_account_member(account_id));

-- INSERT / UPDATE / DELETE: admin+ only (settings-class). Revoking a
-- key is an UPDATE that sets `revoked_at`; we keep DELETE available
-- too for operators who’d rather hard-delete.
DROP POLICY IF EXISTS api_keys_insert ON api_keys;
CREATE POLICY api_keys_insert ON api_keys FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS api_keys_update ON api_keys;
CREATE POLICY api_keys_update ON api_keys FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS api_keys_delete ON api_keys;
CREATE POLICY api_keys_delete ON api_keys FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- ############################################################
-- ##  027_notifications.sql
-- ############################################################

-- ============================================================
-- NOTIFICATIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Recipient — the agent this notification is for.
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'conversation_assigned'
    CHECK (type IN ('conversation_assigned')),
  conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  -- Who triggered the notification. NULL means an automation / the
  -- system did it rather than a signed-in teammate.
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  body TEXT,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON notifications(user_id)
  WHERE read_at IS NULL;

-- Full replica identity so realtime UPDATE payloads include old column
-- values. Without this, payload.old only carries the primary key, which
-- makes it impossible to derive whether a row was unread before the update.
ALTER TABLE notifications REPLICA IDENTITY FULL;

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

-- Recipients can read and mark their own notifications as read.
-- No client INSERT/DELETE policy — rows are created exclusively by
-- the SECURITY DEFINER trigger function below.
DROP POLICY IF EXISTS notifications_select ON notifications;
DROP POLICY IF EXISTS notifications_update ON notifications;
CREATE POLICY notifications_select ON notifications FOR SELECT
  USING (auth.uid() = user_id);
-- Only read_at updates are meaningful from the client; restrict via a
-- column-level security policy so other fields cannot be rewritten.
CREATE POLICY notifications_update ON notifications FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Restrict to read_at column only at the column-privilege level so
-- clients cannot overwrite title, body, or other immutable fields.
REVOKE UPDATE ON notifications FROM authenticated;
GRANT UPDATE (read_at) ON notifications TO authenticated;

-- ============================================================
-- TRIGGER — notify on conversation assignment
-- ============================================================
CREATE OR REPLACE FUNCTION notify_conversation_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_contact_name TEXT;
  v_actor_name TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_agent_id IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.assigned_agent_id IS NULL
       OR NEW.assigned_agent_id IS NOT DISTINCT FROM OLD.assigned_agent_id THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Skip self-assignment — nothing to notify the agent about.
  IF auth.uid() IS NOT NULL AND auth.uid() = NEW.assigned_agent_id THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
  FROM contacts WHERE id = NEW.contact_id;

  IF auth.uid() IS NOT NULL THEN
    SELECT full_name INTO v_actor_name
    FROM profiles WHERE user_id = auth.uid();
  END IF;

  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, title, body
  ) VALUES (
    NEW.account_id,
    NEW.assigned_agent_id,
    'conversation_assigned',
    NEW.id,
    NEW.contact_id,
    auth.uid(),
    'New conversation assigned',
    COALESCE(v_actor_name, 'Someone') || ' assigned you a conversation with '
      || COALESCE(v_contact_name, 'a contact')
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never let a notification failure block the assignment itself.
  RAISE WARNING 'Failed to create assignment notification for conversation %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION notify_conversation_assigned() OWNER TO postgres;

DROP TRIGGER IF EXISTS on_conversation_assigned ON conversations;
CREATE TRIGGER on_conversation_assigned
  AFTER INSERT OR UPDATE OF assigned_agent_id ON conversations
  FOR EACH ROW EXECUTE FUNCTION notify_conversation_assigned();

-- ============================================================
-- ENABLE REALTIME
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE notifications;
  END IF;
END $$;

-- ############################################################
-- ##  028_webhook_endpoints.sql
-- ############################################################

-- ============================================================
-- 028_webhook_endpoints.sql — Outbound event webhooks (public API)
--
-- Lets an account register HTTPS endpoints that wacrm POSTs to when
-- something happens (an inbound message arrives, a delivery status
-- changes, a conversation is created). This is the "react to inbound"
-- half of the public API (#245): instead of polling
-- `GET /api/v1/conversations`, an automation subscribes once and is
-- pushed the events it cares about.
--
-- Design notes
--   - Account-scoped, never user-scoped (same as `api_keys`).
--     `created_by` records who registered it (audit); ON DELETE SET
--     NULL so removing a teammate doesn’t drop their integration’s
--     endpoint.
--   - `secret` is the HMAC signing key. UNLIKE `api_keys` (where we
--     store only a hash because the key is a bearer credential the
--     *client* presents), here *we* sign each outgoing payload with
--     the secret and the receiver verifies it — so we need the
--     plaintext at delivery time. We store it AES-256-GCM-encrypted
--     at rest (same `encrypt()`/`decrypt()` as `whatsapp_config.
--     access_token`), and return the plaintext to the creator exactly
--     once so they can configure their verifier.
--   - `events[]` is the subscription filter (free text[], validated
--     in the app layer against `src/lib/webhooks/events.ts` — a new
--     event type is a code change, not a migration, mirroring scopes).
--   - `failure_count` counts *consecutive* delivery failures; the
--     deliverer auto-sets `is_active = false` once it crosses a
--     threshold so a permanently-dead endpoint stops being retried.
--     A successful delivery resets it to 0.
--
-- RLS
--   Settings-class, mirroring `api_keys`: any member may read the
--   roster; only admin+ may create/update/delete. The delivery path
--   and the public-API management routes both use the service-role
--   client (an API caller has no `auth.uid()`), so RLS is the guard
--   for any dashboard UI that reads the table directly.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS webhook_endpoints (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  url              text NOT NULL,             -- HTTPS endpoint we POST to
  secret           text NOT NULL,             -- AES-256-GCM-encrypted HMAC signing secret
  events           text[] NOT NULL DEFAULT '{}',
  is_active        boolean NOT NULL DEFAULT true,
  last_delivery_at timestamptz,               -- last successful delivery
  failure_count    integer NOT NULL DEFAULT 0, -- consecutive failures; reset to 0 on success
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- Every delivery + management query filters by account_id.
CREATE INDEX IF NOT EXISTS webhook_endpoints_account_id_idx
  ON webhook_endpoints (account_id);

ALTER TABLE webhook_endpoints ENABLE ROW LEVEL SECURITY;

-- SELECT: any member of the account (viewer+) can see the roster.
DROP POLICY IF EXISTS webhook_endpoints_select ON webhook_endpoints;
CREATE POLICY webhook_endpoints_select ON webhook_endpoints FOR SELECT
  USING (is_account_member(account_id));

-- INSERT / UPDATE / DELETE: admin+ only (settings-class).
DROP POLICY IF EXISTS webhook_endpoints_insert ON webhook_endpoints;
CREATE POLICY webhook_endpoints_insert ON webhook_endpoints FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS webhook_endpoints_update ON webhook_endpoints;
CREATE POLICY webhook_endpoints_update ON webhook_endpoints FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS webhook_endpoints_delete ON webhook_endpoints;
CREATE POLICY webhook_endpoints_delete ON webhook_endpoints FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- ============================================================
-- Atomic consecutive-failure counter.
--
-- The deliverer records failures through this function rather than a
-- read-modify-write: two deliveries to the same endpoint can run
-- concurrently (e.g. conversation.created + message.received for one
-- inbound message), and a client-side `count = count + 1` would lose
-- increments, so a dead endpoint might never reach the auto-disable
-- threshold. The `+ 1` and the disable decision happen in one UPDATE.
-- Only ever disables (never re-enables) — re-enabling is an explicit
-- PATCH by an admin, which resets the counter.
-- ============================================================
CREATE OR REPLACE FUNCTION public.record_webhook_failure(
  endpoint_id uuid,
  max_failures int
)
RETURNS void AS $$
  UPDATE webhook_endpoints
  SET failure_count = failure_count + 1,
      is_active = CASE
        WHEN failure_count + 1 >= max_failures THEN false
        ELSE is_active
      END
  WHERE id = endpoint_id;
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public;

-- ############################################################
-- ##  029_ai_reply.sql
-- ############################################################

-- ============================================================
-- 029_ai_reply.sql — AI reply assistant (bring-your-own-key)
--
-- Adds the account-level config for the AI reply assistant plus the
-- two per-conversation columns the auto-reply bot needs to stay
-- bounded.
--
-- Design notes
--   - `ai_configs` is account-scoped and UNIQUE(account_id) — one AI
--     setup per workspace, exactly like `whatsapp_config`. Teammates
--     inside an account share it.
--   - `api_key` is the caller’s own OpenAI / Anthropic key. We call
--     the provider *with* it on every draft/auto-reply, so we need the
--     plaintext at call time — stored AES-256-GCM-encrypted at rest
--     (same `encrypt()`/`decrypt()` as `whatsapp_config.access_token`
--     and `webhook_endpoints.secret`) and never returned to the client
--     after save (the settings UI shows a masked placeholder).
--   - `created_by` records who saved it (audit); ON DELETE SET NULL so
--     removing a teammate doesn’t drop the workspace’s AI config.
--   - `is_active` is the master switch (draft + auto-reply both off
--     when false). `auto_reply_enabled` gates only the inbound bot;
--     `auto_reply_max_per_conversation` caps how many times the bot
--     will answer one thread before going quiet (prevents runaway
--     loops / bill blowout on a chatty customer).
--
--   - `conversations.ai_autoreply_disabled` — set true when the model
--     signals a human handoff, or when someone turns the bot off for
--     that one thread. Sticky: once a conversation is handed off it
--     stays off until explicitly re-enabled.
--   - `conversations.ai_reply_count` — running count of bot auto-
--     replies in the thread, checked against
--     `auto_reply_max_per_conversation`.
--
-- RLS
--   Settings-class, mirroring `whatsapp_config` / `webhook_endpoints`:
--   any member (viewer+) may read the config — the inbox draft button
--   needs to know whether AI is on — but only admin+ may create /
--   update / delete it. The auto-reply path runs under the service-role
--   client (a webhook has no `auth.uid()`), so RLS guards dashboard
--   reads, not the engine.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS ai_configs (
  id                                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id                        uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  created_by                        uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  provider                          text NOT NULL CHECK (provider IN ('openai', 'anthropic')),
  model                             text NOT NULL,
  api_key                           text NOT NULL,            -- AES-256-GCM-encrypted BYO provider key
  system_prompt                     text,                     -- business context / persona / tone
  is_active                         boolean NOT NULL DEFAULT false,
  auto_reply_enabled                boolean NOT NULL DEFAULT false,
  auto_reply_max_per_conversation   integer NOT NULL DEFAULT 3
                                      CHECK (auto_reply_max_per_conversation BETWEEN 1 AND 20),
  created_at                        timestamptz NOT NULL DEFAULT now(),
  updated_at                        timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE ai_configs ENABLE ROW LEVEL SECURITY;

-- SELECT: any member of the account (viewer+) can see the config so
-- the inbox knows whether the "Draft with AI" affordance is live.
DROP POLICY IF EXISTS ai_configs_select ON ai_configs;
CREATE POLICY ai_configs_select ON ai_configs FOR SELECT
  USING (is_account_member(account_id));

-- INSERT / UPDATE / DELETE: admin+ only (settings-class).
DROP POLICY IF EXISTS ai_configs_insert ON ai_configs;
CREATE POLICY ai_configs_insert ON ai_configs FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_configs_update ON ai_configs;
CREATE POLICY ai_configs_update ON ai_configs FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_configs_delete ON ai_configs;
CREATE POLICY ai_configs_delete ON ai_configs FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- Keep updated_at fresh on every write.
CREATE OR REPLACE FUNCTION public.update_ai_configs_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS ai_configs_updated_at ON ai_configs;
CREATE TRIGGER ai_configs_updated_at
  BEFORE UPDATE ON ai_configs
  FOR EACH ROW
  EXECUTE FUNCTION public.update_ai_configs_updated_at();

-- ============================================================
-- Per-conversation auto-reply control.
-- ============================================================
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS ai_autoreply_disabled boolean NOT NULL DEFAULT false;

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS ai_reply_count integer NOT NULL DEFAULT 0;

-- ============================================================
-- Atomic auto-reply slot claim.
--
-- The bot claims a reply slot through this function rather than a
-- read-then-write from the app: two inbound messages on one
-- conversation can be processed concurrently, and a client-side
-- "read count, check < cap, then increment" would let both pass the
-- check and overshoot the per-conversation cap. Here the cap check and
-- the `+ 1` happen in a single UPDATE, so exactly `max_replies` slots
-- can ever be claimed. Returns true when a slot was claimed (the caller
-- may send), false when the cap is already reached (skip).
-- ============================================================
CREATE OR REPLACE FUNCTION public.claim_ai_reply_slot(
  conversation_id uuid,
  max_replies integer
)
RETURNS boolean AS $$
  WITH claimed AS (
    UPDATE conversations
    SET ai_reply_count = ai_reply_count + 1
    WHERE id = conversation_id
      AND ai_reply_count < max_replies
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM claimed);
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public;

-- The auto-reply bot claims slots under the service-role client (the
-- inbound webhook has no auth.uid()), so it needs EXECUTE. SECURITY
-- DEFINER alone is not enough — it sets the privileges the function runs
-- *with*, not who may call it. Without this grant the RPC fails with
-- permission-denied on instances where the default PUBLIC execute
-- privilege has been revoked (hardened / self-hosted Supabase), and the
-- bot silently never replies. Only the service role claims slots, so we
-- grant to it alone (mirrors 007 / 012). See migration 031 / issue #345.
GRANT EXECUTE ON FUNCTION public.claim_ai_reply_slot(uuid, integer) TO service_role;

-- ############################################################
-- ##  030_ai_knowledge.sql
-- ############################################################

-- ============================================================
-- 030_ai_knowledge.sql — AI knowledge base (RAG grounding)
--
-- Gives the AI assistant (migration 029) an account-owned knowledge
-- base — FAQ / policy / product text — that it retrieves into every
-- draft and auto-reply, so it can answer business-specific questions
-- instead of handing off.
--
-- Hybrid retrieval:
--   - Lexical: a generated `fts` tsvector on each chunk, ranked with
--     ts_rank. Works for every account with no extra credentials.
--   - Semantic: an optional pgvector `embedding` per chunk (OpenAI
--     text-embedding-3-small, 1536 dims), populated only when the
--     account configures an embeddings key. Anthropic-only accounts
--     (Anthropic has no embeddings API) keep the lexical path with
--     zero extra setup.
--
-- pgvector: `CREATE EXTENSION IF NOT EXISTS vector` works on a stock
-- Postgres. On hosted Supabase the extension usually lives in the
-- `extensions` schema — if your project pins that, run
-- `create extension if not exists vector with schema extensions;`
-- once, then this file is a no-op for the extension.
--
-- RLS: settings-class, mirroring `ai_configs` / `whatsapp_config` —
-- any member may read the knowledge base; only admin+ may change it.
-- The retrieval RPCs and the ingest path run under the service-role
-- client (the auto-reply bot has no auth.uid()), so RLS guards
-- dashboard reads.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS vector;

-- Optional embeddings key (OpenAI-compatible). When set, the KB is
-- embedded and semantic search turns on. Stored AES-256-GCM-encrypted,
-- same as ai_configs.api_key.
ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS embeddings_api_key text;

-- ============================================================
-- Documents — one row per KB entry the user pastes (title + body).
-- ============================================================
CREATE TABLE IF NOT EXISTS ai_knowledge_documents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  title       text NOT NULL,
  content     text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_knowledge_documents_account_id_idx
  ON ai_knowledge_documents (account_id);

ALTER TABLE ai_knowledge_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_knowledge_documents_select ON ai_knowledge_documents;
CREATE POLICY ai_knowledge_documents_select ON ai_knowledge_documents FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS ai_knowledge_documents_insert ON ai_knowledge_documents;
CREATE POLICY ai_knowledge_documents_insert ON ai_knowledge_documents FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_knowledge_documents_update ON ai_knowledge_documents;
CREATE POLICY ai_knowledge_documents_update ON ai_knowledge_documents FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_knowledge_documents_delete ON ai_knowledge_documents;
CREATE POLICY ai_knowledge_documents_delete ON ai_knowledge_documents FOR DELETE
  USING (is_account_member(account_id, 'admin'));

CREATE OR REPLACE FUNCTION public.update_ai_knowledge_documents_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS ai_knowledge_documents_updated_at ON ai_knowledge_documents;
CREATE TRIGGER ai_knowledge_documents_updated_at
  BEFORE UPDATE ON ai_knowledge_documents
  FOR EACH ROW
  EXECUTE FUNCTION public.update_ai_knowledge_documents_updated_at();

-- ============================================================
-- Chunks — retrieval units. `account_id` is denormalized off the
-- document so the match RPCs and RLS filter without a join.
-- ============================================================
CREATE TABLE IF NOT EXISTS ai_knowledge_chunks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id  uuid NOT NULL REFERENCES ai_knowledge_documents(id) ON DELETE CASCADE,
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  chunk_index  integer NOT NULL DEFAULT 0,
  content      text NOT NULL,
  -- Language-neutral FTS config: wacrm is used in many languages
  -- (its markets include BR / LATAM / IN), and this lexical path is the
  -- fallback for accounts without an embeddings key. `’simple’` tokenizes
  -- + lowercases without English-only stemming/stopwords, so it degrades
  -- gracefully in any language. (Per-account language config is a
  -- follow-up; accounts wanting paraphrase/morphology matching add an
  -- embeddings key for the semantic path.)
  fts          tsvector GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED,
  embedding    vector(1536),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_account_id_idx
  ON ai_knowledge_chunks (account_id);
CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_document_id_idx
  ON ai_knowledge_chunks (document_id);
CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_fts_idx
  ON ai_knowledge_chunks USING gin (fts);
-- Cosine-distance ANN index for the semantic path. Rows with a NULL
-- embedding (lexical-only accounts) are simply absent from it.
--
-- HNSW (not IVFFlat): per-account knowledge bases start empty and grow
-- incrementally, and IVFFlat must be trained on existing rows — built
-- against an empty/tiny table its centroids are meaningless and recall
-- is poor until it’s large and REINDEXed. HNSW needs no training and is
-- accurate from the first row.
CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_embedding_idx
  ON ai_knowledge_chunks USING hnsw (embedding vector_cosine_ops);

ALTER TABLE ai_knowledge_chunks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_knowledge_chunks_select ON ai_knowledge_chunks;
CREATE POLICY ai_knowledge_chunks_select ON ai_knowledge_chunks FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS ai_knowledge_chunks_insert ON ai_knowledge_chunks;
CREATE POLICY ai_knowledge_chunks_insert ON ai_knowledge_chunks FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_knowledge_chunks_update ON ai_knowledge_chunks;
CREATE POLICY ai_knowledge_chunks_update ON ai_knowledge_chunks FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_knowledge_chunks_delete ON ai_knowledge_chunks;
CREATE POLICY ai_knowledge_chunks_delete ON ai_knowledge_chunks FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- ============================================================
-- Retrieval RPCs. Both SECURITY DEFINER and hard-scoped to the passed
-- account_id so the service-role caller can only ever read one
-- account’s chunks.
-- ============================================================

-- Lexical: full-text rank. `plainto_tsquery` turns a raw customer
-- message into a query safely (no operator injection). Uses the same
-- language-neutral `’simple’` config as the stored `fts` column.
CREATE OR REPLACE FUNCTION public.match_ai_knowledge_fts(
  p_account_id  uuid,
  p_query       text,
  p_match_count integer
)
RETURNS TABLE (id uuid, content text, rank real) AS $$
  SELECT c.id,
         c.content,
         ts_rank(c.fts, plainto_tsquery('simple', p_query)) AS rank
  FROM ai_knowledge_chunks c
  WHERE c.account_id = p_account_id
    AND c.fts @@ plainto_tsquery('simple', p_query)
  ORDER BY rank DESC
  LIMIT GREATEST(p_match_count, 0);
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- Semantic: cosine distance against the query embedding. Only rows
-- that actually have an embedding participate.
--
-- `p_query_embedding` is declared `text` (not `vector`) and cast inside:
-- the caller sends the canonical pgvector literal `[0.1,0.2,...]` as a
-- plain string, so there’s no ambiguity in how PostgREST binds a JSON
-- value to a `vector` parameter. Casting a literal to a constant vector
-- still lets the HNSW index serve the `<=>` order-by.
CREATE OR REPLACE FUNCTION public.match_ai_knowledge_semantic(
  p_account_id      uuid,
  p_query_embedding text,
  p_match_count     integer
)
RETURNS TABLE (id uuid, content text, distance real) AS $$
  SELECT c.id,
         c.content,
         (c.embedding <=> p_query_embedding::vector(1536)) AS distance
  FROM ai_knowledge_chunks c
  WHERE c.account_id = p_account_id
    AND c.embedding IS NOT NULL
  ORDER BY c.embedding <=> p_query_embedding::vector(1536)
  LIMIT GREATEST(p_match_count, 0);
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- Lock down EXECUTE (mirrors migrations 018 / 025). These are
-- SECURITY DEFINER and would otherwise default to PUBLIC — i.e. the
-- anon role — which, since the function bypasses RLS and only gates on
-- the passed account_id, would let an unauthenticated caller read any
-- account’s knowledge base. The draft path calls them as `authenticated`
-- and the auto-reply bot as `service_role`.
REVOKE ALL ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.match_ai_knowledge_semantic(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_semantic(uuid, text, integer) TO authenticated, service_role;

-- ############################################################
-- ##  031_ai_reply_slot_grant.sql
-- ############################################################

-- ============================================================
-- 031_ai_reply_slot_grant.sql — fix: AI auto-reply never fires
--
-- Migration 029 created `claim_ai_reply_slot(uuid, integer)` as a
-- SECURITY DEFINER function but never GRANTed EXECUTE on it — the only
-- function in the schema missing its grant (cf. 007, 012, 018, 019,
-- 025, 030, which all grant EXECUTE explicitly).
--
-- SECURITY DEFINER changes the privileges a function runs *with*, not
-- who may *call* it: the caller still needs EXECUTE. On Postgres
-- instances where the default PUBLIC execute privilege on public-schema
-- functions has been revoked (standard on hardened / self-hosted
-- Supabase), `service_role` therefore cannot invoke it. The AI
-- auto-reply path runs entirely under the service-role client (the
-- inbound webhook has no auth.uid()), so `db.rpc(’claim_ai_reply_slot’)`
-- fails with permission-denied, the caller bails before sending, and the
-- bot silently never answers ANY inbound message — while the Playground
-- (which never claims a slot) keeps working. See issue #345.
--
-- Only the service role ever claims a slot, so we grant to it alone —
-- matching the increment-counter precedent in 007 / 012, and never
-- exposing a counter-mutating function to end users.
--
-- Idempotent — GRANT is a no-op when the privilege already exists.
-- ============================================================

GRANT EXECUTE ON FUNCTION public.claim_ai_reply_slot(uuid, integer) TO service_role;

-- ############################################################
-- ##  032_fix_ai_knowledge_membership.sql
-- ############################################################

-- ============================================================
-- 032_fix_ai_knowledge_membership.sql — stop cross-account KB
--                                        reads (GHSA-fg5p-2qc3-jmxr, H2)
--
-- The problem
--
--   `match_ai_knowledge_fts` and `match_ai_knowledge_semantic`
--   (migration 030) are SECURITY DEFINER, so they bypass RLS. They
--   filter only on the caller-supplied `p_account_id` and never
--   call `is_account_member()`, yet they are GRANTed to
--   `authenticated`. The 030 header assumed only the service-role
--   bot would call them, but any logged-in user can hit PostgREST
--   directly with a foreign `p_account_id` and read another
--   tenant’s knowledge base:
--
--     POST /rest/v1/rpc/match_ai_knowledge_fts
--       { "p_account_id": "<victim>", "p_query": "price",
--         "p_match_count": 1000 }
--
-- The fix
--
--   Recreate both functions as SECURITY INVOKER — the only change
--   is the security mode; the bodies are byte-for-byte the same.
--   The existing SELECT policy
--     ai_knowledge_chunks_select = is_account_member(account_id)
--   then governs `authenticated` callers, so a foreign
--   `p_account_id` returns zero rows, while the auto-reply bot
--   (service_role) still bypasses RLS and works unchanged. This
--   mirrors the deliberate SECURITY INVOKER choice in
--   `filter_contacts_by_tags` (migration 025).
--
--   The legitimate draft path already passes the caller’s *own*
--   accountId (see src/lib/ai/knowledge.ts → retrieveKnowledge),
--   so it keeps returning that account’s chunks under RLS.
--
-- NOTE FOR MAINTAINER
--
--   This migration was not run against a live database. Validate
--   the two checks at the bottom in your own environment. If you
--   would rather keep these SECURITY DEFINER, the alternative is to
--   add `AND (auth.role() = ’service_role’ OR
--   is_account_member(p_account_id))` to each WHERE clause instead.
-- ============================================================

-- Lexical: full-text rank. Body unchanged from migration 030 —
-- only SECURITY DEFINER → SECURITY INVOKER differs.
CREATE OR REPLACE FUNCTION public.match_ai_knowledge_fts(
  p_account_id  uuid,
  p_query       text,
  p_match_count integer
)
RETURNS TABLE (id uuid, content text, rank real) AS $$
  SELECT c.id,
         c.content,
         ts_rank(c.fts, plainto_tsquery('simple', p_query)) AS rank
  FROM ai_knowledge_chunks c
  WHERE c.account_id = p_account_id
    AND c.fts @@ plainto_tsquery('simple', p_query)
  ORDER BY rank DESC
  LIMIT GREATEST(p_match_count, 0);
$$ LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public;

-- Semantic: cosine distance. Body unchanged from migration 030 —
-- only SECURITY DEFINER → SECURITY INVOKER differs.
CREATE OR REPLACE FUNCTION public.match_ai_knowledge_semantic(
  p_account_id      uuid,
  p_query_embedding text,
  p_match_count     integer
)
RETURNS TABLE (id uuid, content text, distance real) AS $$
  SELECT c.id,
         c.content,
         (c.embedding <=> p_query_embedding::vector(1536)) AS distance
  FROM ai_knowledge_chunks c
  WHERE c.account_id = p_account_id
    AND c.embedding IS NOT NULL
  ORDER BY c.embedding <=> p_query_embedding::vector(1536)
  LIMIT GREATEST(p_match_count, 0);
$$ LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public;

-- Re-assert the EXECUTE grants (CREATE OR REPLACE preserves them,
-- but keep them explicit and re-runnable — mirrors migration 030).
REVOKE ALL ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.match_ai_knowledge_semantic(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_semantic(uuid, text, integer) TO authenticated, service_role;

-- ============================================================
-- Manual validation (run against a live instance — no automated
-- SQL test harness exists in this repo):
--
--   1. As a non-member JWT, calling either RPC with a foreign
--      p_account_id must return zero rows:
--        POST /rest/v1/rpc/match_ai_knowledge_fts
--          { "p_account_id": "<other-account>", "p_query": "price",
--            "p_match_count": 1000 }              -> []
--   2. The draft flow (own accountId, authenticated) and the
--      auto-reply bot (service_role) must still return the
--      account’s own chunks.
-- ============================================================

-- ############################################################
-- ##  033_ai_reply_polish.sql
-- ############################################################

-- ============================================================
-- 033_ai_reply_polish.sql — AI reply assistant polish
--
-- Follow-ups to 029_ai_reply / 030_ai_knowledge that make the
-- auto-reply bot visible and controllable from the inbox, complete the
-- handoff, and record token spend:
--
--   1. messages.ai_generated       — marks a reply the bot sent (vs a
--                                     deterministic Flow/bot send), so
--                                     the inbox can badge it "AI".
--   2. ai_configs.handoff_agent_id — where a handed-off conversation is
--                                     routed. NULL = leave unassigned
--                                     (drop into the shared queue).
--   3. conversations.ai_handoff_summary
--                                  — a short internal note the bot writes
--                                    when it hands off, surfaced to the
--                                    agent who takes over.
--   4. ai_usage_log                — per-run provider token usage, for
--                                    cost visibility on the account’s BYO
--                                    key. Written by the service role from
--                                    the draft route + auto-reply bot.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- 1. Mark AI-generated messages.
--
-- Auto-replies are inserted as sender_type=’bot’ (same as Flow sends);
-- this column is the only thing that distinguishes an LLM reply from a
-- deterministic one, so the inbox can show the "AI" badge on the right
-- bubbles only.
-- ============================================================
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS ai_generated boolean NOT NULL DEFAULT false;

-- ============================================================
-- 2. Handoff routing target + 3. handoff summary.
-- ============================================================
ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS handoff_agent_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS ai_handoff_summary text;

-- ============================================================
-- 4. Per-run token-usage log.
--
-- One row per LLM call (draft or auto-reply). Best-effort: the writer
-- never blocks a reply on a failed insert. Kept append-only; prune with
-- a scheduled job if it grows (an active account writes a handful of
-- rows per conversation).
--
-- RLS: admin+ read (spend is billing-class, not something a viewer/agent
-- needs). Writes come from the service-role client (webhook + route),
-- which bypasses RLS, so there is no INSERT policy for `authenticated`.
-- ============================================================
CREATE TABLE IF NOT EXISTS ai_usage_log (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id   uuid REFERENCES conversations(id) ON DELETE SET NULL,
  -- ’auto_reply’ | ’draft’ — which surface spent the tokens.
  mode              text NOT NULL CHECK (mode IN ('auto_reply', 'draft')),
  provider          text NOT NULL CHECK (provider IN ('openai', 'anthropic')),
  model             text NOT NULL,
  prompt_tokens     integer NOT NULL DEFAULT 0,
  completion_tokens integer NOT NULL DEFAULT 0,
  total_tokens      integer NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- Account-scoped, newest-first reads (usage dashboards, "spend this
-- month") — the only access pattern.
CREATE INDEX IF NOT EXISTS idx_ai_usage_log_account_created
  ON ai_usage_log(account_id, created_at DESC);

ALTER TABLE ai_usage_log ENABLE ROW LEVEL SECURITY;

-- SELECT: admin+ only (spend visibility is settings/billing-class).
DROP POLICY IF EXISTS ai_usage_log_select ON ai_usage_log;
CREATE POLICY ai_usage_log_select ON ai_usage_log FOR SELECT
  USING (is_account_member(account_id, 'admin'));

-- No INSERT/UPDATE/DELETE policies for `authenticated`: the log is
-- written exclusively by the service role (webhook + draft route) and
-- is never mutated from the client.

-- ############################################################
-- ##  034_fix_profiles_update_rls.sql
-- ############################################################

-- ============================================================
-- 034_fix_profiles_update_rls.sql — lock down privilege columns
--                                    on profiles (GHSA-fg5p-2qc3-jmxr, C1)
--
-- NOTE: renamed from 031 → 034 to resolve a duplicate migration version.
-- The 031 slot was already taken by 031_ai_reply_slot_grant.sql (#345),
-- so shipping this as 031 too made a clean `supabase db` apply fail with
-- a duplicate schema_migrations key (SQLSTATE 23505). This migration is
-- idempotent (DROP POLICY IF EXISTS / CREATE OR REPLACE) and independent
-- of the AI tables, so re-sequencing it after 033 is safe.
--
-- The problem
--
--   The `profiles_update` RLS policy from migration 017 gates on
--   `auth.uid() = user_id` only — it lets a user edit their *own*
--   row, which is correct for self-service fields (full_name,
--   avatar). But `account_role` and `account_id` also live on
--   `profiles`, and they are the source of truth for
--   `is_account_member()`. RLS constrains *which rows* you may
--   update, not *which columns*, and no column-level GRANT or
--   trigger guards them. So the normal `authenticated` browser
--   client can self-serve a privilege escalation / tenant move:
--
--     -- viewer self-promotes to owner of the shared account
--     UPDATE profiles SET account_role = ’owner’ WHERE user_id = auth.uid();
--     -- attacker relocates into a victim tenant
--     UPDATE profiles SET account_id = ’<victim>’ WHERE user_id = auth.uid();
--
--   Both pass the WITH CHECK because `user_id` is unchanged.
--
-- The fix
--
--   A BEFORE UPDATE trigger that rejects any change to
--   `account_role` / `account_id` when the caller is the
--   `authenticated` role (the browser). The legitimate writers are
--   unaffected:
--     - handle_new_user + the 018/019 member/invitation RPCs are
--       SECURITY DEFINER owned by `postgres`, so `current_user` is
--       `postgres`, not `authenticated`.
--     - the server backend runs as `service_role`.
--   Self-service edits that leave both columns untouched (the
--   IS DISTINCT FROM checks are false) also pass through freely.
--
--   Membership stays owned by the supervised RPCs (018/019), which
--   is exactly the model migration 018’s header describes.
--
-- NOTE FOR MAINTAINER
--
--   `current_user` is the reliable discriminator here because every
--   sanctioned writer runs as postgres (DEFINER) or service_role,
--   and PostgREST’s browser clients run as `authenticated`. If you
--   ever add a NON-definer RPC or a new role that must write these
--   columns, extend the guard’s role check accordingly.
--
--   VALIDATED (2026-09-09, P0-SEC-06). This header used to end with
--   "this migration was not run against a live database", which for a
--   privilege-escalation defence is the same as not having one: it
--   was never known to work. It has now been run against a live
--   instance, through PostgREST, with a real viewer’s JWT:
--
--     PATCH profiles {"account_role":"owner"}      -> 403 / 42501
--     PATCH profiles {"account_id":"<other>"}      -> 403 / 42501
--     PATCH profiles {"full_name":"..."}           -> 204
--     rpc/set_member_role (as owner)               -> 204
--
--   The counterweights matter as much as the denials: a trigger that
--   rejected every write to `profiles` would pass the first two and
--   break the product.
--
--   This is now a standing regression test, not a one-off: see
--   e2e/privilege-columns.spec.ts. Verified that it detects the
--   absence -- dropping this trigger fails its three attack cases,
--   and the two counterweights keep passing. While the trigger was
--   dropped the viewer really did end up `admin` in the other
--   tenant, which is what the attack does when nothing stops it.
-- ============================================================

CREATE OR REPLACE FUNCTION public.enforce_profile_privilege_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF (NEW.account_role IS DISTINCT FROM OLD.account_role
      OR NEW.account_id IS DISTINCT FROM OLD.account_id)
     AND current_user = 'authenticated'
  THEN
    RAISE EXCEPTION
      'account_role and account_id cannot be changed directly; use the account member/invitation RPCs'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_profile_privilege_columns() OWNER TO postgres;

DROP TRIGGER IF EXISTS enforce_profile_privilege_columns ON public.profiles;
CREATE TRIGGER enforce_profile_privilege_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_privilege_columns();

-- ============================================================
-- Validation
--
-- Automated, and run on every `pnpm test:e2e`:
--   e2e/privilege-columns.spec.ts
--
-- Against a client project you have just migrated, the same four
-- checks by hand — the catalog can only tell you the trigger exists,
-- not that it works:
--
--   1. As a viewer/member JWT via PostgREST, both of these must
--      return 42501 (insufficient_privilege):
--        PATCH /rest/v1/profiles?user_id=eq.<self> { "account_role": "owner" }
--        PATCH /rest/v1/profiles?user_id=eq.<self> { "account_id": "<other>" }
--   2. A self-service edit that leaves both columns alone must
--      still succeed:
--        PATCH /rest/v1/profiles?user_id=eq.<self> { "full_name": "New Name" }
--   3. The member/invitation RPCs (set_member_role,
--      transfer_account_ownership, redeem_invitation) must still
--      succeed — they run SECURITY DEFINER as postgres.
--
-- docs/deploy/check-applied.sql carries the copy-pasteable curl for
-- step 1, and docs/deploy/coolify.md places it in the deploy order.
-- ============================================================

-- ############################################################
-- ##  035_interactive_messages.sql
-- ############################################################

-- ============================================================
-- 035_interactive_messages.sql
--
-- Full support for WhatsApp interactive messages (reply buttons +
-- list messages) beyond the Flows subsystem.
--
--   1. messages.interactive_payload — the structured payload of an
--      OUTBOUND interactive message (buttons / list) so it round-trips:
--      the thread can re-render the buttons/rows we sent, not just the
--      body text. Migration 010 already added ’interactive’ to the
--      content_type CHECK and the inbound `interactive_reply_id`
--      column, so no CHECK change is needed here.
--
--   2. quick_replies — reusable snippets (plain text OR a saved
--      interactive message) an agent can insert from the inbox
--      composer. Account-scoped, same tenancy model as automations.
-- ============================================================

-- 1. Outbound interactive payload -----------------------------
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS interactive_payload JSONB;

-- 2. Quick replies --------------------------------------------
CREATE TABLE IF NOT EXISTS quick_replies (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  -- Tenancy. Every member of the account shares its quick replies.
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Author / audit only — never used for tenancy isolation.
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  -- ’text’ snippets carry `content_text`; ’interactive’ snippets carry
  -- `interactive_payload` (validated app-side against Meta’s limits).
  kind TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'interactive')),
  content_text TEXT,
  interactive_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quick_replies_account ON quick_replies(account_id);

ALTER TABLE quick_replies ENABLE ROW LEVEL SECURITY;

-- Account-scoped policies mirroring automations (see 017): any member
-- can read; agent+ can create / edit / delete.
DROP POLICY IF EXISTS quick_replies_select ON quick_replies;
DROP POLICY IF EXISTS quick_replies_insert ON quick_replies;
DROP POLICY IF EXISTS quick_replies_update ON quick_replies;
DROP POLICY IF EXISTS quick_replies_delete ON quick_replies;
CREATE POLICY quick_replies_select ON quick_replies FOR SELECT
  USING (is_account_member(account_id));
CREATE POLICY quick_replies_insert ON quick_replies FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY quick_replies_update ON quick_replies FOR UPDATE
  USING (is_account_member(account_id, 'agent'));
CREATE POLICY quick_replies_delete ON quick_replies FOR DELETE
  USING (is_account_member(account_id, 'agent'));

DROP TRIGGER IF EXISTS set_updated_at ON quick_replies;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON quick_replies
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ############################################################
-- ##  036_conversation_contact_dedup.sql
-- ############################################################

-- ============================================================
-- 036_conversation_contact_dedup
--
-- Prevent the same contact from fragmenting into multiple
-- conversations within one account (issue #363).
--
-- The inbound webhook and the public-API resolver both follow a
-- "one conversation per (account, contact)" convention, but that
-- convention was only ever enforced in application code with a
-- `.single()` / `.maybeSingle()` lookup and no DB constraint. Two
-- problems compounded:
--
--   1. A race (Meta retries a delivery, or a batch delivers two
--      messages that fan out to concurrent `after()` runs) let two
--      inserts both miss the lookup and create two conversations —
--      unlike contacts (migration 022) there was no unique index and
--      no unique-violation backstop.
--   2. Once ≥2 conversations existed for a contact, the `.single()`
--      lookup errored on *every* subsequent inbound message, so the
--      code fell through and created yet another conversation each
--      time — the duplication snowballed, which is what the reporter
--      saw (a wall of duplicate chats for one number).
--
-- This migration mirrors 022_contact_phone_dedup:
--   1. merges existing duplicate conversations into the oldest row,
--      re-pointing every conversation-scoped child first so nothing
--      is lost;
--   2. adds a UNIQUE index on (account_id, contact_id) — the
--      authoritative guarantee that covers every write path.
--
-- Idempotent. **No data loss** — duplicate conversations are merged,
-- not dropped: child rows (messages, message_reactions, deals,
-- flow_runs, notifications, ai_usage_log) are re-pointed to the
-- surviving (oldest) conversation before the losers are deleted.
-- ============================================================

-- 1) One-time (re-runnable) merge of existing duplicates.
--    SECURITY DEFINER so it can re-point rows across tables
--    regardless of the caller’s RLS; it only ever collapses
--    conversations that share the same (account_id, contact_id).
CREATE OR REPLACE FUNCTION public.merge_duplicate_conversations()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_group    RECORD;
  v_survivor UUID;
  v_losers   UUID[];
  v_all      UUID[];
  v_merged   INTEGER := 0;
BEGIN
  FOR v_group IN
    SELECT account_id,
           contact_id,
           array_agg(id ORDER BY created_at ASC, id ASC) AS ids,
           COALESCE(SUM(unread_count), 0)                AS total_unread
    FROM conversations
    GROUP BY account_id, contact_id
    HAVING count(*) > 1
  LOOP
    v_all      := v_group.ids;
    v_survivor := v_all[1];
    v_losers   := v_all[2:array_length(v_all, 1)];

    -- Re-point every conversation-scoped child from the losers onto
    -- the survivor. None of these carry a conversation-scoped unique
    -- constraint (message_id is intentionally non-unique — see
    -- migration 009), so a plain UPDATE is safe. Doing this BEFORE the
    -- delete is what saves the ON DELETE CASCADE children (messages,
    -- message_reactions, notifications) from being removed with the
    -- loser conversations.
    UPDATE messages          SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE message_reactions SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE deals             SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE flow_runs         SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE notifications     SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE ai_usage_log      SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);

    -- Roll the merged unread counts onto the survivor and re-derive
    -- its last-message summary from the now-complete message set, so
    -- the surviving thread reflects the full history.
    UPDATE conversations c
    SET unread_count      = v_group.total_unread,
        last_message_text = lm.content_text,
        last_message_at   = lm.created_at,
        updated_at        = NOW()
    FROM (
      SELECT content_text, created_at
      FROM messages
      WHERE conversation_id = v_survivor
      ORDER BY created_at DESC
      LIMIT 1
    ) lm
    WHERE c.id = v_survivor;

    -- Survivor may have no messages at all (edge case). Still fold in
    -- the merged unread count in that case.
    UPDATE conversations
    SET unread_count = v_group.total_unread,
        updated_at   = NOW()
    WHERE id = v_survivor
      AND NOT EXISTS (SELECT 1 FROM messages WHERE conversation_id = v_survivor);

    DELETE FROM conversations WHERE id = ANY(v_losers);

    v_merged := v_merged + COALESCE(array_length(v_losers, 1), 0);
  END LOOP;

  RETURN v_merged;
END;
$$;

ALTER FUNCTION public.merge_duplicate_conversations() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.merge_duplicate_conversations() FROM PUBLIC;

-- Collapse whatever duplicates exist right now.
SELECT public.merge_duplicate_conversations();

-- 2) Authoritative guarantee: one conversation per (account, contact).
--    Every write path (inbound webhook, public-API resolver) now has a
--    DB-level backstop, and its unique-violation handling can re-resolve
--    the winning row instead of compounding duplicates.
CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_account_contact
  ON conversations (account_id, contact_id);

-- ############################################################
-- ##  037_attribution.sql
-- ############################################################

-- ============================================================
-- 037_attribution
--
-- Record where every lead came from.
--
-- Until now a contact carried no notion of origin: a lead that
-- arrived from a paid Click-to-WhatsApp ad was indistinguishable
-- from someone who typed the number off a business card. That makes
-- the obvious marketing questions unanswerable — what did this lead
-- cost, which campaign is actually producing sales, what is the ROI.
--
-- Meta already hands us the answer and we were dropping it on the
-- floor: an inbound message that originated from a Click-to-WhatsApp
-- ad carries a `referral` object whose `source_id` is the **ad id**
-- (plus `ctwa_clid`, the ad headline and the ad’s URL). The webhook
-- never read that field. This migration gives it somewhere to live.
--
-- Two places, on purpose:
--
--   1. `contacts.source*` — the **first touch**, denormalised onto the
--      contact so the common queries ("leads from campaign X this
--      month", "how many organic leads") are a plain indexed filter.
--      Written once and never overwritten: the campaign that earned
--      the lead keeps the credit even if the person later clicks
--      another ad.
--
--   2. `attribution_events` — an append-only log of **every** touch.
--      It costs almost nothing and buys two things the denormalised
--      columns cannot: re-attribution (at webhook time we only know
--      the ad id — the campaign it belongs to is resolved later
--      against the Marketing API) and a path to multi-touch
--      attribution without another migration.
--
-- `campaign_id` is deliberately nullable and untyped (TEXT, the Meta
-- id) — it is filled in asynchronously by the ads sync, which does
-- not exist yet. Nothing here depends on the ads tables, so this
-- migration stands on its own.
--
-- RLS: reads for any member; no client writes. Rows are created by
-- the webhook through the service-role client, exactly like messages.
-- ============================================================

-- ============================================================
-- FIRST-TOUCH COLUMNS ON contacts
-- ============================================================
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'unknown',
  -- Meta ad id (referral.source_id). Kept even after the campaign is
  -- resolved so we can re-resolve if the mapping ever changes.
  ADD COLUMN IF NOT EXISTS source_ad_id TEXT,
  -- Filled in by the ads sync once ad -> campaign is resolved.
  ADD COLUMN IF NOT EXISTS source_campaign_id TEXT,
  -- Raw referral / link payload, for debugging and for fields we do
  -- not promote to columns (headline, media type, utm bag, ...).
  ADD COLUMN IF NOT EXISTS source_meta JSONB,
  ADD COLUMN IF NOT EXISTS source_captured_at TIMESTAMPTZ;

-- Keep the vocabulary closed but not an enum — a fork adding a source
-- should only have to touch this CHECK and the matching TS constant
-- in src/lib/attribution/sources.ts.
ALTER TABLE contacts DROP CONSTRAINT IF EXISTS contacts_source_check;
ALTER TABLE contacts ADD CONSTRAINT contacts_source_check
  CHECK (source IN (
    'meta_ads',    -- Click-to-WhatsApp ad (captured automatically)
    'google_ads',  -- Google Ads (via a tracked link or set by hand)
    'organic',     -- wrote in on their own
    'web',         -- website / landing page
    'referral',    -- word of mouth
    'manual',      -- created by an agent (import, typed in)
    'other',
    'unknown'      -- not classified yet
  ));

CREATE INDEX IF NOT EXISTS idx_contacts_account_source
  ON contacts(account_id, source);

-- Partial: only attributed contacts participate in campaign rollups.
CREATE INDEX IF NOT EXISTS idx_contacts_account_campaign
  ON contacts(account_id, source_campaign_id, created_at DESC)
  WHERE source_campaign_id IS NOT NULL;

-- Lets the ads sync find contacts whose ad has not been mapped to a
-- campaign yet without scanning the whole table.
CREATE INDEX IF NOT EXISTS idx_contacts_unresolved_ad
  ON contacts(account_id, source_ad_id)
  WHERE source_ad_id IS NOT NULL AND source_campaign_id IS NULL;

-- ============================================================
-- ATTRIBUTION EVENT LOG
-- ============================================================
CREATE TABLE IF NOT EXISTS attribution_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  -- WhatsApp message id that carried the referral. Also the dedup key
  -- (see the unique index below).
  wamid TEXT,
  source TEXT NOT NULL DEFAULT 'unknown'
    CHECK (source IN (
      'meta_ads', 'google_ads', 'organic', 'web',
      'referral', 'manual', 'other', 'unknown'
    )),
  ad_id TEXT,
  campaign_id TEXT,
  ctwa_clid TEXT,
  headline TEXT,
  source_url TEXT,
  raw JSONB,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Meta retries webhook deliveries, and a retry replays the same
-- message id. Without this the same ad click would be logged twice
-- and inflate every "leads per campaign" count. Partial because
-- non-webhook sources (a tracked link, a manual reclassification)
-- have no wamid.
CREATE UNIQUE INDEX IF NOT EXISTS idx_attribution_events_wamid
  ON attribution_events(account_id, wamid)
  WHERE wamid IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_attribution_events_account_time
  ON attribution_events(account_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_attribution_events_contact
  ON attribution_events(contact_id, occurred_at DESC);

-- Work queue for the ads sync: events whose ad is not mapped yet.
CREATE INDEX IF NOT EXISTS idx_attribution_events_unresolved
  ON attribution_events(account_id, ad_id)
  WHERE ad_id IS NOT NULL AND campaign_id IS NULL;

ALTER TABLE attribution_events ENABLE ROW LEVEL SECURITY;

-- SELECT: any member (viewer+) — this is reporting data.
-- No INSERT/UPDATE/DELETE policy: the webhook and the ads sync write
-- through the service-role client, which bypasses RLS. Keeping the
-- log append-only from the client’s point of view means a compromised
-- browser session cannot rewrite attribution history.
DROP POLICY IF EXISTS attribution_events_select ON attribution_events;
CREATE POLICY attribution_events_select ON attribution_events FOR SELECT
  USING (is_account_member(account_id));

-- ============================================================
-- TEACH THE TAG FILTER ABOUT SOURCES
--
-- The Contacts page resolves its tag filter server-side through
-- `filter_contacts_by_tags` (migration 025) so a tag covering many
-- contacts can’t truncate the result or break the total count. The
-- new source filter has to go through the same function: applying it
-- client-side on top of an already-paginated result would filter
-- *within* the current page and report a total that doesn’t match
-- what’s shown.
--
-- Adding a defaulted 5th parameter cannot be done with CREATE OR
-- REPLACE — it produces an overload, and then the existing 4-argument
-- calls become ambiguous ("function is not unique"). So drop the old
-- signature first. Idempotent: the DROP is a no-op on re-run.
-- ============================================================
DROP FUNCTION IF EXISTS public.filter_contacts_by_tags(UUID[], TEXT, INT, INT);

CREATE OR REPLACE FUNCTION public.filter_contacts_by_tags(
  p_tag_ids UUID[],
  p_search TEXT DEFAULT NULL,
  p_limit INT DEFAULT 25,
  p_offset INT DEFAULT 0,
  p_source TEXT DEFAULT NULL
)
RETURNS TABLE (contact contacts, total_count BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH matched AS (
    -- Distinct contacts having ANY of the selected tags (OR),
    -- narrowed by the same name/phone/email search as the list and,
    -- when given, by lead source (AND — it narrows, it doesn’t widen).
    SELECT DISTINCT c.id, c.created_at
    FROM contacts c
    JOIN contact_tags ct ON ct.contact_id = c.id
    WHERE ct.tag_id = ANY(p_tag_ids)
      AND (p_source IS NULL OR c.source = p_source)
      AND (
        p_search IS NULL
        OR c.name ILIKE '%' || p_search || '%'
        OR c.phone ILIKE '%' || p_search || '%'
        OR c.email ILIKE '%' || p_search || '%'
      )
  ),
  page AS (
    -- count(*) OVER() is evaluated before LIMIT, so it is the full
    -- match total regardless of the page being returned.
    SELECT id, count(*) OVER() AS total_count
    FROM matched
    ORDER BY created_at DESC, id
    LIMIT p_limit OFFSET p_offset
  )
  SELECT c AS contact, page.total_count
  FROM page
  JOIN contacts c ON c.id = page.id
  ORDER BY c.created_at DESC, c.id;
$$;

ALTER FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) TO authenticated;

-- ############################################################
-- ##  038_ad_platforms.sql
-- ############################################################

-- ============================================================
-- 038_ad_platforms
--
-- Connect an ad account, sync its campaigns and daily spend, and
-- resolve the ad ids captured by migration 037 into campaigns.
--
-- Four tables, each doing one job:
--
--   ad_accounts     — the connection (one per platform per account).
--                     Token is encrypted the same way whatsapp_config
--                     encrypts its access token (AES-GCM, see
--                     src/lib/whatsapp/encryption.ts) — same threat
--                     model: a row leak (backup, RLS bug) must not
--                     hand over a live credential.
--
--   ad_campaigns    — one row per Meta campaign (or a manually-added
--                     row for a platform with no API, e.g. Google).
--                     `is_manual` distinguishes the two so the UI
--                     knows whether "spend" is synced or typed in.
--
--   ad_entities     — the ad -> campaign map. This is the missing
--                     link: attribution_events and contacts only ever
--                     learn an *ad* id from the webhook referral; nothing
--                     in the WhatsApp API says what campaign that ad
--                     belongs to. The sync asks the Marketing API and
--                     stores the answer here, once per ad, so campaign
--                     rollups don’t need a live API call per lead.
--
--   ad_metrics_daily — one row per campaign per day: spend, impressions,
--                     clicks. UNIQUE(campaign_id, date) makes the sync
--                     idempotent — re-running it for a date range
--                     overwrites that day’s numbers instead of adding
--                     a second copy, which matters because Meta revises
--                     a day’s spend for a short window after it ends.
--
-- All four are account-scoped and RLS-gated the same way as every
-- other table since migration 017: is_account_member(account_id) for
-- reads, admin+ for anything that changes the connection or campaign
-- list. Nothing here is client-writable for ad_metrics_daily except
-- manual entries — the API sync writes through the service-role
-- client, same as the WhatsApp webhook.
-- ============================================================

-- ============================================================
-- AD ACCOUNTS (the connection)
-- ============================================================
CREATE TABLE IF NOT EXISTS ad_accounts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('meta', 'google', 'other')),
  -- Meta: "act_<id>". Free-form for other platforms.
  external_id TEXT NOT NULL,
  name TEXT NOT NULL,
  -- The currency Meta (or the operator, for manual platforms) reports
  -- spend in. Compared against accounts.default_currency at read time
  -- to decide whether ROI can be shown as a number or only as a
  -- warning — there is no FX conversion (migration 021’s precedent).
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  -- NULL for a manual-only platform (nothing to authenticate).
  access_token_encrypted TEXT,
  token_expires_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'connected'
    CHECK (status IN ('connected', 'disconnected', 'error')),
  -- Human-readable detail on the last sync/connect failure, shown in
  -- Settings. NULL when status = ’connected’ and nothing has failed.
  last_error TEXT,
  last_synced_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, platform, external_id)
);

CREATE INDEX IF NOT EXISTS idx_ad_accounts_account
  ON ad_accounts(account_id);

ALTER TABLE ad_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_accounts_select ON ad_accounts;
CREATE POLICY ad_accounts_select ON ad_accounts FOR SELECT
  USING (is_account_member(account_id));

-- Connecting/editing/removing an ad platform is an account-wide
-- setting, same bar as whatsapp_config and api_keys: admin+.
DROP POLICY IF EXISTS ad_accounts_insert ON ad_accounts;
CREATE POLICY ad_accounts_insert ON ad_accounts FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ad_accounts_update ON ad_accounts;
CREATE POLICY ad_accounts_update ON ad_accounts FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ad_accounts_delete ON ad_accounts;
CREATE POLICY ad_accounts_delete ON ad_accounts FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- ============================================================
-- CAMPAIGNS
-- ============================================================
CREATE TABLE IF NOT EXISTS ad_campaigns (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  ad_account_id UUID NOT NULL REFERENCES ad_accounts(id) ON DELETE CASCADE,
  -- Meta campaign id for a synced row. For a manually-added campaign
  -- (Google, a bare tracked link — Phase 3) this is operator-chosen
  -- text, namespaced by ad_account_id so it can’t collide with a real
  -- Meta id.
  external_id TEXT NOT NULL,
  name TEXT NOT NULL,
  objective TEXT,
  effective_status TEXT,
  daily_budget NUMERIC(12,2),
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  -- True for a campaign the operator typed in rather than one the
  -- Meta sync discovered — drives "Sync" vs "Edit spend" in the UI.
  is_manual BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (ad_account_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_ad_campaigns_account
  ON ad_campaigns(account_id);
CREATE INDEX IF NOT EXISTS idx_ad_campaigns_ad_account
  ON ad_campaigns(ad_account_id);

ALTER TABLE ad_campaigns ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_campaigns_select ON ad_campaigns;
CREATE POLICY ad_campaigns_select ON ad_campaigns FOR SELECT
  USING (is_account_member(account_id));

-- Only manual campaigns are ever client-inserted (a synced campaign
-- is created by the service-role sync). The CHECK enforces that at
-- the database level rather than trusting the client not to lie.
DROP POLICY IF EXISTS ad_campaigns_insert ON ad_campaigns;
CREATE POLICY ad_campaigns_insert ON ad_campaigns FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin') AND is_manual = TRUE);

DROP POLICY IF EXISTS ad_campaigns_update ON ad_campaigns;
CREATE POLICY ad_campaigns_update ON ad_campaigns FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ad_campaigns_delete ON ad_campaigns;
CREATE POLICY ad_campaigns_delete ON ad_campaigns FOR DELETE
  USING (is_account_member(account_id, 'admin') AND is_manual = TRUE);

-- ============================================================
-- AD -> CAMPAIGN MAP
--
-- One row per ad the sync has seen, whether or not it resolved. A
-- failed resolution (deleted ad, permissions issue) still gets a row
-- with campaign_id = NULL and last_error set, so the sync doesn’t
-- retry the same broken ad on every run.
-- ============================================================
CREATE TABLE IF NOT EXISTS ad_entities (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  ad_account_id UUID NOT NULL REFERENCES ad_accounts(id) ON DELETE CASCADE,
  ad_id TEXT NOT NULL,
  ad_name TEXT,
  adset_id TEXT,
  adset_name TEXT,
  campaign_id UUID REFERENCES ad_campaigns(id) ON DELETE SET NULL,
  last_error TEXT,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, ad_id)
);

CREATE INDEX IF NOT EXISTS idx_ad_entities_campaign
  ON ad_entities(campaign_id);

ALTER TABLE ad_entities ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_entities_select ON ad_entities;
CREATE POLICY ad_entities_select ON ad_entities FOR SELECT
  USING (is_account_member(account_id));

-- No client write policy — populated exclusively by the sync through
-- the service-role client, like attribution_events.

-- ============================================================
-- DAILY METRICS
-- ============================================================
CREATE TABLE IF NOT EXISTS ad_metrics_daily (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  campaign_id UUID NOT NULL REFERENCES ad_campaigns(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  spend NUMERIC(12,2) NOT NULL DEFAULT 0,
  impressions BIGINT NOT NULL DEFAULT 0,
  clicks BIGINT NOT NULL DEFAULT 0,
  -- Meta’s own count of conversations started from this campaign
  -- (the `actions` insight, type onsite_conversion.messaging_conversation_started_7d).
  -- Kept alongside the CRM’s own contact count rather than merged with
  -- it — the two use different attribution windows and will not
  -- always agree; showing both is more honest than picking one.
  messaging_started INTEGER,
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  origin TEXT NOT NULL DEFAULT 'api' CHECK (origin IN ('api', 'manual')),
  raw JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (campaign_id, date)
);

CREATE INDEX IF NOT EXISTS idx_ad_metrics_daily_account_date
  ON ad_metrics_daily(account_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_ad_metrics_daily_campaign_date
  ON ad_metrics_daily(campaign_id, date DESC);

ALTER TABLE ad_metrics_daily ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_metrics_daily_select ON ad_metrics_daily;
CREATE POLICY ad_metrics_daily_select ON ad_metrics_daily FOR SELECT
  USING (is_account_member(account_id));

-- Manual entry (a Google campaign’s spend, typed in) is the one
-- client-writable path; API-synced rows come from the service-role
-- sync and bypass RLS entirely.
DROP POLICY IF EXISTS ad_metrics_daily_insert ON ad_metrics_daily;
CREATE POLICY ad_metrics_daily_insert ON ad_metrics_daily FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin') AND origin = 'manual');

DROP POLICY IF EXISTS ad_metrics_daily_update ON ad_metrics_daily;
CREATE POLICY ad_metrics_daily_update ON ad_metrics_daily FOR UPDATE
  USING (is_account_member(account_id, 'admin') AND origin = 'manual');

DROP POLICY IF EXISTS ad_metrics_daily_delete ON ad_metrics_daily;
CREATE POLICY ad_metrics_daily_delete ON ad_metrics_daily FOR DELETE
  USING (is_account_member(account_id, 'admin') AND origin = 'manual');

-- ############################################################
-- ##  039_deal_closed_at.sql
-- ############################################################

-- ============================================================
-- 039_deal_closed_at
--
-- Add `deals.closed_at`, set exactly once when a deal is marked
-- won/lost, and never touched again by ordinary edits.
--
-- Why this can’t reuse `updated_at`: `updated_at` moves every time a
-- deal is edited — renaming a won deal, fixing a typo in its notes,
-- reassigning it to another rep, all bump it. `pipeline-analytics.tsx`
-- already leans on it as a "closed this month" proxy, which is
-- approximately right for a quiet deal but silently wrong the moment
-- someone touches a closed deal for an unrelated reason.
--
-- The ROI work about to land (src/lib/ads/roi.ts) makes this exact:
-- it sums the value of won deals attributed to a campaign, filtered
-- to a date range. Using `updated_at` there would let an unrelated
-- edit shift a deal’s revenue into a different month’s ROI, or in/out
-- of the requested range entirely. `closed_at` is the one column that
-- only ever means "when this deal was decided".
--
-- Backfill: for the existing ’won’/’lost’ rows, `updated_at` is the
-- best available approximation of when they closed (better than
-- `created_at`, which is when the deal was opened, or NULL, which
-- would exclude every historical deal from every ROI query until it’s
-- next touched). New closes get the accurate value going forward from
-- the write sites this migration’s companion code change updates.
-- ============================================================

ALTER TABLE deals ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;

UPDATE deals
SET closed_at = updated_at
WHERE status IN ('won', 'lost') AND closed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_deals_account_closed_at
  ON deals(account_id, closed_at)
  WHERE closed_at IS NOT NULL;

-- ############################################################
-- ##  040_tracked_links.sql
-- ############################################################

-- ============================================================
-- 040_tracked_links
--
-- Attribution for channels that don’t hand us a referral of their
-- own: Google Ads, a landing page, a printed flyer. Meta gives us an
-- ad id on the first inbound message for free (migration 037); none
-- of these do. A tracked link is how we get the same signal manually:
-- `crm.example.com/l/<slug>` redirects to a pre-filled
-- `wa.me/<number>?text=...` whose text carries a short opaque code
-- (`[#a1b2c3]`, see src/lib/attribution/ref-token.ts). The webhook
-- looks for that code on the first message when there’s no Meta
-- referral, and attributes the lead the same way (migration 037’s
-- `attribution_events` + `contacts.source*`, first-touch).
--
-- `slug` doubles as the code embedded in the message — one identifier,
-- not two — and is globally unique (not per-account) because the
-- public /l/<slug> route has no account context to scope by; it has
-- to find the right account from the slug alone.
--
-- `campaign_id` is optional: a link can point at a specific manually
-- entered campaign (so its clicks/leads roll into that campaign’s ROI)
-- or stand alone as a bare source label with no campaign underneath
-- (e.g. a generic "organic" link for a print flyer).
--
-- No FK to whatsapp_config for the destination number: wacrm stores
-- no display_phone_number column (it’s fetched live from Meta when
-- needed), and the redirect route must not depend on a live Meta call
-- to stay fast and available. The operator enters the number once,
-- same as they would when generating a wa.me link by hand.
-- ============================================================

CREATE TABLE IF NOT EXISTS tracked_links (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('google_ads', 'web', 'organic', 'other')),
  campaign_id UUID REFERENCES ad_campaigns(id) ON DELETE SET NULL,
  -- E.164, digits-only preferred (the redirect builds wa.me/<this>).
  whatsapp_number TEXT NOT NULL,
  message_template TEXT NOT NULL DEFAULT '',
  clicks INTEGER NOT NULL DEFAULT 0,
  last_clicked_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tracked_links_account
  ON tracked_links(account_id);
CREATE INDEX IF NOT EXISTS idx_tracked_links_campaign
  ON tracked_links(campaign_id)
  WHERE campaign_id IS NOT NULL;

ALTER TABLE tracked_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tracked_links_select ON tracked_links;
CREATE POLICY tracked_links_select ON tracked_links FOR SELECT
  USING (is_account_member(account_id));

-- Creating/editing/removing a tracked link is a workspace setting,
-- same bar as ad_campaigns: admin+.
DROP POLICY IF EXISTS tracked_links_insert ON tracked_links;
CREATE POLICY tracked_links_insert ON tracked_links FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS tracked_links_update ON tracked_links;
CREATE POLICY tracked_links_update ON tracked_links FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS tracked_links_delete ON tracked_links;
CREATE POLICY tracked_links_delete ON tracked_links FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- The public redirect route reads by slug with the service-role
-- client (no session — a customer clicking the link isn’t signed in),
-- so it bypasses RLS entirely; the SELECT policy above is only what a
-- signed-in dashboard user sees.

-- ============================================================
-- ATOMIC CLICK COUNTER
--
-- The redirect route has no session and no read-modify-write step to
-- spare — supabase-js has no `clicks = clicks + 1` update expression,
-- and a JS-side read-then-write would race two simultaneous clicks
-- (a real possibility right when an ad goes live). A single UPDATE
-- does the increment atomically; SECURITY DEFINER so the service-role
-- caller doesn’t need a bespoke RLS carve-out just for this counter.
-- ============================================================
CREATE OR REPLACE FUNCTION public.increment_tracked_link_clicks(p_link_id UUID)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE tracked_links
  SET clicks = clicks + 1, last_clicked_at = NOW()
  WHERE id = p_link_id;
$$;

ALTER FUNCTION public.increment_tracked_link_clicks(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.increment_tracked_link_clicks(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_tracked_link_clicks(UUID) TO service_role;

-- ############################################################
-- ##  041_deal_assignment.sql
-- ############################################################

-- ============================================================
-- 041_deal_assignment
--
-- Notify a teammate when a deal is assigned to them — the deal-side
-- counterpart to `notify_conversation_assigned` (migration 027).
--
-- Two differences from that trigger, both from how the two tables are
-- shaped:
--
--   1. `conversations.assigned_agent_id` stores an `auth.users.id`
--      directly, so that trigger uses NEW.assigned_agent_id as
--      notifications.user_id as-is. `deals.assigned_to` instead
--      references `profiles(id)` (migration 002), so this trigger
--      resolves it to the assignee’s `profiles.user_id` first — that’s
--      the id `notifications.user_id` (an auth.users FK) actually needs.
--
--   2. No `deal_id` column is added to `notifications`. The click
--      handler on the Notifications page already deep-links via
--      `conversation_id` when present and otherwise just marks the row
--      read without navigating (see notifications/page.tsx) — this
--      trigger reuses that existing column when the deal happens to
--      have a linked conversation, rather than growing the schema for
--      a dedicated deals deep-link.
-- ============================================================

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'deal_assigned'));

CREATE OR REPLACE FUNCTION notify_deal_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_assignee_user_id UUID;
  v_contact_name TEXT;
  v_actor_name TEXT;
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
  -- assigned_to pointing at no resolvable profile (stale FK, cross-account
  -- data) — nothing sane to notify.
  IF v_assignee_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Skip self-assignment — nothing to notify the agent about.
  IF auth.uid() IS NOT NULL AND auth.uid() = v_assignee_user_id THEN
    RETURN NEW;
  END IF;

  IF NEW.contact_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
    FROM contacts WHERE id = NEW.contact_id;
  END IF;

  IF auth.uid() IS NOT NULL THEN
    SELECT full_name INTO v_actor_name
    FROM profiles WHERE user_id = auth.uid();
  END IF;

  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, title, body
  ) VALUES (
    NEW.account_id,
    v_assignee_user_id,
    'deal_assigned',
    NEW.conversation_id,
    NEW.contact_id,
    auth.uid(),
    'New deal assigned',
    COALESCE(v_actor_name, 'Someone') || ' assigned you a deal: ' ||
      COALESCE(NULLIF(NEW.title, ''), 'Untitled deal') ||
      CASE WHEN v_contact_name IS NOT NULL THEN ' (' || v_contact_name || ')' ELSE '' END
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never let a notification failure block the assignment itself.
  RAISE WARNING 'Failed to create deal-assignment notification for deal %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION notify_deal_assigned() OWNER TO postgres;

DROP TRIGGER IF EXISTS on_deal_assigned ON deals;
CREATE TRIGGER on_deal_assigned
  AFTER INSERT OR UPDATE OF assigned_to ON deals
  FOR EACH ROW EXECUTE FUNCTION notify_deal_assigned();

-- ############################################################
-- ##  042_ads_hardening.sql
-- ############################################################

-- ============================================================
-- 042_ads_hardening
--
-- Three corrections to the ads subsystem (037-041), all found by
-- reviewing the code rather than by it failing — because each one only
-- misbehaves once a day has passed, which same-day testing never sees.
--
--   1. Retry bookkeeping for ad resolution. Migration 038’s comment
--      claimed a failed resolution "doesn’t retry the same broken ad on
--      every run" — true, but it never retries it *at all*, because the
--      sync skipped any ad_id that had a row in ad_entities regardless
--      of why. A transient Graph API error, a rate-limit, or the very
--      common "ad resolved but its campaign isn’t synced yet" therefore
--      stranded that ad permanently: its contacts kept
--      source_campaign_id = NULL and never appeared in the campaign’s
--      leads or revenue. `attempts` + `last_attempt_at` let the sync
--      back off and give up deliberately instead of by accident.
--
--   2. The ad account’s own timezone. Meta reports insight dates in the
--      ad account’s timezone, the operator reads the /campaigns page in
--      the browser’s, and the server writes in its own — three clocks
--      that will not always agree. Storing the one Meta uses lets
--      Settings show the mismatch instead of quietly presenting numbers
--      that look off by a day for no visible reason.
--
--   3. A missing WITH CHECK. `ad_metrics_daily_update` (038) restricts
--      which rows an admin may update but not what they may write, so
--      an API-synced row could be flipped to origin = ’manual’ and
--      hand-edited. The INSERT policy already enforces manual-only;
--      this makes UPDATE agree with it.
-- ============================================================

-- ============================================================
-- 1. RETRY BOOKKEEPING
--
-- `resolved_at` keeps meaning "when this ad actually resolved" — it is
-- not overloaded as "when we last tried", which is what
-- `last_attempt_at` is for. Existing rows start at 0 attempts so they
-- get a fresh chance under the new policy: rows stranded by the old
-- behaviour are exactly the ones worth retrying once this ships.
-- ============================================================
ALTER TABLE ad_entities
  ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_attempt_at TIMESTAMPTZ;

-- The sync’s per-run scan is "unresolved ads for this account". Partial
-- index because resolved rows are the vast majority over time and are
-- never scanned by it.
CREATE INDEX IF NOT EXISTS idx_ad_entities_unresolved
  ON ad_entities(account_id)
  WHERE campaign_id IS NULL;

-- ============================================================
-- 2. AD ACCOUNT TIMEZONE
--
-- From Meta’s `timezone_name` on the ad account (e.g. ’America/Lima’).
-- Nullable: manual platforms (Google, other) have no such concept, and
-- Meta accounts connected before this migration only fill it on their
-- next reconnect.
-- ============================================================
ALTER TABLE ad_accounts
  ADD COLUMN IF NOT EXISTS timezone TEXT;

-- ============================================================
-- 3. MANUAL-ONLY WRITES ON UPDATE
-- ============================================================
DROP POLICY IF EXISTS ad_metrics_daily_update ON ad_metrics_daily;
CREATE POLICY ad_metrics_daily_update ON ad_metrics_daily FOR UPDATE
  USING (is_account_member(account_id, 'admin') AND origin = 'manual')
  WITH CHECK (is_account_member(account_id, 'admin') AND origin = 'manual');

-- ############################################################
-- ##  043_account_branding.sql
-- ############################################################

-- ============================================================
-- 043_account_branding
--
-- Per-account branding: a logo and a display name that replace the
-- hardcoded product mark in the sidebar and the browser tab.
--
-- Before this, the sidebar rendered a fixed lucide glyph plus the
-- i18n string `Sidebar.title` ("CRM Template for WhatsApp"), and the
-- browser tab always read "wacrm". Neither came from the database, so
-- a single deployment serving several client accounts showed every one
-- of them the same generic mark. This adds the two columns the app
-- needs to white-label itself per account.
--
-- Both columns are nullable and NULL means "no branding configured",
-- which is what every existing row gets. That is deliberate: a NULL
-- keeps the current hardcoded behaviour byte for byte, so this
-- migration cannot change what an existing install looks like.
--
-- `brand_name` is written together with `accounts.name` by the
-- settings UI (one visible field writes both). `name` stays the
-- account identity used by invitations and the members list;
-- `brand_name` doubles as the unambiguous "this account opted into
-- branding" flag, which the server needs because it cannot run the
-- clients heuristic of comparing the account name against the users
-- own full name.
--
-- RLS on accounts: no change needed. The existing `accounts_update`
-- policy (017) already restricts writes to admins+, which is exactly
-- who should change an account-wide setting. Storage RLS is a
-- different matter and is defined below.
--
-- Idempotent - safe to re-run.
-- ============================================================

-- ============================================================
-- 1. Branding columns on accounts
-- ============================================================
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS brand_name TEXT;

-- Bounded so the sidebar and the browser tab cannot be blown out by a
-- pasted essay. The lower bound of 1 matters as much as the upper one:
-- it forces the UI to write NULL rather than an empty string, keeping
-- "no branding" a single representable state instead of two.
ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_brand_name_len;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_brand_name_len
  CHECK (brand_name IS NULL OR char_length(brand_name) BETWEEN 1 AND 60);

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS logo_url TEXT;

-- Defence in depth only - the app writes this from getPublicUrl(), so
-- the shape is already controlled. The check exists so a hand-edited
-- row cannot put something that is not a URL into an attribute that
-- ends up in an <img src> and a <link rel="icon">. Plain http is
-- allowed because local Supabase serves storage over
-- http://127.0.0.1:54321.
ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_logo_url_shape;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_logo_url_shape
  CHECK (logo_url IS NULL OR logo_url ~ '^https?://');

-- ============================================================
-- 2. brand-assets storage bucket
--
-- Mirrors `chat-media` (migration 023) and its account-scoped path
-- convention:
--
--   brand-assets/account-<account_id>/<timestamp>-<basename>.<ext>
--
-- Public, because the logo is also served as the browser favicon and
-- inside an <img> on every dashboard page - a signed URL would expire
-- and break the tab icon.
--
-- 1 MB, far below the 16 MB media buckets: this renders at 32x32 as a
-- favicon and 32x32 in the sidebar, so anything larger is wasted bytes
-- on every page load.
--
-- No SVG in the MIME allow-list, on purpose. The bucket is public, so
-- an SVG opened at its own URL is rendered as a document by the
-- browser and can execute script in the Storage origin, which is
-- shared by every bucket of this Supabase project. PNG/JPEG/WebP cover
-- every logo a customer will bring, and raster files carry no script.
-- GIF is left out too - an animated favicon is not a feature.
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'brand-assets',
  'brand-assets',
  TRUE,
  1048576, -- 1 MB
  ARRAY[
    'image/png',
    'image/jpeg',
    'image/webp'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ============================================================
-- 3. Storage RLS - public reads, admin-only writes
--
-- Same account-scoped predicate as migration 023 (the first path
-- segment must be `account-<account_id>` for an account the caller
-- belongs to), plus a role filter that 023 does not have.
--
-- The role filter is the point: chat media is something any agent
-- sends all day, but the company logo is account-wide identity. An
-- agent who can attach a photo to a conversation should not be able to
-- replace the mark every colleague and every browser tab sees. This
-- mirrors `accounts_update` (017), which already limits the columns
-- themselves to admins+ - without it the two halves of the same
-- feature would disagree on who may change it.
--
-- Drop-then-create (Postgres has no CREATE POLICY IF NOT EXISTS).
-- ============================================================
DROP POLICY IF EXISTS "Brand assets are publicly readable" ON storage.objects;
CREATE POLICY "Brand assets are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'brand-assets');

DROP POLICY IF EXISTS "Admins can upload brand assets" ON storage.objects;
CREATE POLICY "Admins can upload brand assets"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'brand-assets'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role IN ('owner', 'admin')
    )
  );

DROP POLICY IF EXISTS "Admins can update brand assets" ON storage.objects;
CREATE POLICY "Admins can update brand assets"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'brand-assets'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role IN ('owner', 'admin')
    )
  );

DROP POLICY IF EXISTS "Admins can delete brand assets" ON storage.objects;
CREATE POLICY "Admins can delete brand assets"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'brand-assets'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role IN ('owner', 'admin')
    )
  );

-- ============================================================
-- 4. Refresh the PostgREST schema cache
--
-- PostgREST answers from a cached copy of the schema. Until it
-- reloads, selecting `brand_name` returns 42703 ("column does not
-- exist") even though the column is right there - which is how issue
-- #294 took down the whole account context once already, because a
-- failed select on `accounts` is not a degraded read, it is a thrown
-- error that blanks the profile.
--
-- This NOTIFY is asynchronous and therefore not a guarantee, so the
-- application code stays defensive as well (the branding read never
-- throws, and the auth hook retries with the legacy column list). This
-- just closes the window in the common case.
-- ============================================================
NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  044_meta_app_per_account.sql
-- ############################################################

-- ============================================================
-- 044_meta_app_per_account
--
-- Lets an account bring its own Meta app (App ID + App Secret)
-- instead of sharing the one deployment-wide app configured via
-- META_APP_ID / META_APP_SECRET in the environment.
--
-- Why this exists:
--   A client who owns their own Business Manager will not hand admin
--   access to their WABA to the agency’s Meta app — they connect
--   through their own app instead. Until now that meant a second
--   full deployment (its own Coolify service, its own env vars) per
--   such client. These columns let them configure their own app from
--   Settings on the SAME deployment.
--
-- All three columns are nullable except webhook_token:
--   meta_app_id / meta_app_secret_encrypted — NULL means "no app of
--     its own configured yet"; the webhook and template code fall
--     back to the deployment-wide META_APP_ID / META_APP_SECRET env
--     vars. This is what keeps every existing row (and therefore
--     every number in production today) working unchanged.
--   webhook_token — NOT NULL, backfilled below. This is the path
--     segment for this account’s dedicated webhook URL
--     (/api/whatsapp/webhook/<token>), which is what makes a
--     per-account app secret usable at all: Meta signs the whole
--     request body with the app secret, so the server has to know
--     which secret to check BEFORE it can trust anything in that
--     body — a URL segment is the only thing available at that
--     point. It is a routing token, not a bearer credential (the
--     HMAC signature is what actually authenticates), so it is
--     stored as plain, opaque text rather than hashed, the same way
--     phone_number_id is.
--
-- App secret is encrypted the same way whatsapp_config.access_token
-- already is (AES-256-GCM, see src/lib/whatsapp/encryption.ts) —
-- same threat model: a row leak must not hand over a live secret
-- that could be used to forge webhook deliveries.
--
-- Idempotent — safe to re-run.
-- ============================================================

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS meta_app_id TEXT,
  ADD COLUMN IF NOT EXISTS meta_app_secret_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS webhook_token TEXT;

-- Backfill existing rows with a unique token before the NOT NULL /
-- UNIQUE constraints below. gen_random_uuid() is built in since
-- PG13 (pgcrypto not required) and 001_initial_schema.sql already
-- relies on the same guarantee elsewhere.
UPDATE whatsapp_config
SET webhook_token = replace(gen_random_uuid()::text, '-', '')
WHERE webhook_token IS NULL;

ALTER TABLE whatsapp_config
  ALTER COLUMN webhook_token SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'whatsapp_config_webhook_token_key'
      AND conrelid = 'whatsapp_config'::regclass
  ) THEN
    ALTER TABLE whatsapp_config
      ADD CONSTRAINT whatsapp_config_webhook_token_key
      UNIQUE (webhook_token);
  END IF;
END $$;

-- Hot path for the per-account webhook route: look up the config by
-- token on every inbound delivery.
CREATE INDEX IF NOT EXISTS idx_whatsapp_config_webhook_token
  ON whatsapp_config (webhook_token);

-- Refresh PostgREST’s schema cache so the new columns are selectable
-- immediately — see migration 043’s note on issue #294 for why this
-- matters rather than being cosmetic.
NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  045_conversation_owner_delete.sql
-- ############################################################

-- ============================================================
-- Conversation deletion: restrict to the account owner, and stop
-- linked deals from blocking it.
--
-- Two independent problems, both on the delete path.
--
-- 1. RLS was more permissive than anyone realised. 017 created
--
--      conversations_delete ... USING (is_account_member(account_id, ’agent’))
--
--    so any agent could already wipe a conversation. The dashboard
--    inbox talks to PostgREST directly from the browser
--    (conversation-list.tsx reads/writes via the browser client), so a
--    role check in a route handler would gate the button and nothing
--    else — the policy is the actual boundary. Deletion is
--    irreversible and takes the whole message history with it, so it
--    belongs with the other owner-only destructive operations
--    (canDeleteAccount / canTransferOwnership in lib/auth/roles.ts).
--
-- 2. deals.conversation_id was declared REFERENCES conversations(id)
--    with no ON DELETE action (001_initial_schema.sql), so Postgres
--    defaults to NO ACTION. Deleting a conversation that was ever
--    attached to a deal fails with:
--
--      ERROR 23503: update or delete on table "conversations" violates
--      foreign key constraint "deals_conversation_id_fkey" on table "deals"
--
--    Same class of bug 004 fixed for contacts, and the same fix: SET
--    NULL, not CASCADE. A deal is history — it holds its own value,
--    stage and close date, and losing it because someone tidied up an
--    old chat would be silent data loss. The column is already
--    nullable, so no DROP NOT NULL is needed here.
--
-- The rest of the conversation subtree already handles the delete:
-- messages / message_reactions / notifications CASCADE, and
-- flow_runs / ai_usage_log / attribution_events SET NULL. Engine-level
-- CASCADE does not run the child tables’ RLS, so tightening
-- conversations_delete is enough to gate the whole subtree.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ── conversations delete policy: agent -> owner ────────────────
DROP POLICY IF EXISTS conversations_delete ON conversations;

CREATE POLICY conversations_delete ON conversations
  FOR DELETE USING (is_account_member(account_id, 'owner'));

-- ── deals.conversation_id ──────────────────────────────────────
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'deals_conversation_id_fkey'
      AND conrelid = 'deals'::regclass
  ) THEN
    ALTER TABLE deals
      DROP CONSTRAINT deals_conversation_id_fkey;
  END IF;
END $$;

ALTER TABLE deals
  ADD CONSTRAINT deals_conversation_id_fkey
    FOREIGN KEY (conversation_id) REFERENCES conversations(id)
    ON DELETE SET NULL;

-- ############################################################
-- ##  046_fix_contact_merge_conversation_index.sql
-- ############################################################

-- ============================================================
-- 046_fix_contact_merge_conversation_index
--
-- `merge_duplicate_contacts()` (migration 022) has been broken since
-- migration 036 landed, and the breakage only shows up once BOTH are
-- applied — which is why it went unnoticed.
--
-- 022 collapses duplicate contacts by re-pointing their children onto
-- the survivor, conversations included:
--
--     UPDATE conversations SET contact_id = v_survivor
--      WHERE contact_id = ANY(v_losers);
--
-- 036 then added UNIQUE (account_id, contact_id) on conversations. So
-- the moment a contact group holds more than one conversation between
-- its members, that UPDATE drops a second conversation onto the same
-- contact and dies with 23505 — taking the whole merge with it:
--
--     duplicate key value violates unique constraint
--     "idx_conversations_account_contact"
--
-- The two migrations are individually correct and mutually exclusive in
-- effect. Merging contacts REQUIRES merging their conversations first;
-- 022 predates the constraint that made that mandatory.
--
-- This migration:
--   1. extracts the per-group merge into `merge_contact_group(uuid[])`,
--      which collapses the group’s conversations into one BEFORE
--      re-pointing it — the order the unique index demands;
--   2. rewrites `merge_duplicate_contacts()` to drive that core, so the
--      by-phone entry point behaves identically to before, minus the
--      crash.
--
-- `merge_contact_group` is deliberately callable on its own: contacts
-- written with an empty phone are exempt from the partial unique index
-- (022: `WHERE phone_normalized <> ’’`) and therefore invisible to the
-- by-phone grouping, so the only way to collapse them is by id.
--
-- Idempotent. **No data loss** — every conversation-scoped child is
-- re-pointed onto the surviving conversation before the losers are
-- deleted, so ON DELETE CASCADE never reaches a message.
-- ============================================================

-- ------------------------------------------------------------
-- Core: merge an explicit set of contacts into the oldest of them.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.merge_contact_group(p_ids UUID[])
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_all           UUID[];
  v_survivor      UUID;
  v_losers        UUID[];
  v_accounts      INTEGER;
  v_conv_survivor UUID;
  v_conv_unread   INTEGER;
BEGIN
  -- Oldest first: the survivor is the row every other write path already
  -- converges on (see findOrCreateConversation’s `order by created_at`).
  SELECT array_agg(id ORDER BY created_at ASC, id ASC)
    INTO v_all
    FROM contacts
   WHERE id = ANY(p_ids);

  IF v_all IS NULL OR array_length(v_all, 1) < 2 THEN
    RETURN 0;
  END IF;

  -- Refuse to merge across tenants. Nothing should ever call this with a
  -- mixed set, and silently collapsing two accounts’ contacts would be
  -- an unrecoverable tenancy breach — fail loudly instead.
  SELECT count(DISTINCT account_id) INTO v_accounts
    FROM contacts WHERE id = ANY(v_all);
  IF v_accounts > 1 THEN
    RAISE EXCEPTION 'merge_contact_group: refusing to merge contacts across % accounts', v_accounts;
  END IF;

  v_survivor := v_all[1];
  v_losers   := v_all[2:array_length(v_all, 1)];

  -- ---- conversations ---------------------------------------
  -- This block is the whole point of the migration. Re-pointing the
  -- losers’ conversations directly at the survivor violates
  -- idx_conversations_account_contact as soon as the group holds two,
  -- so collapse them into a single conversation FIRST, then move that
  -- one. Children are re-pointed before the delete so the cascade
  -- never takes a message with it.
  SELECT id INTO v_conv_survivor
    FROM conversations
   WHERE contact_id = ANY(v_all)
   ORDER BY created_at ASC, id ASC
   LIMIT 1;

  IF v_conv_survivor IS NOT NULL THEN
    SELECT COALESCE(SUM(unread_count), 0) INTO v_conv_unread
      FROM conversations WHERE contact_id = ANY(v_all);

    UPDATE messages          SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE message_reactions SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE deals             SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE flow_runs         SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE notifications     SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE ai_usage_log      SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);

    DELETE FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor;

    -- One conversation left in the group: now the re-point is safe.
    UPDATE conversations
       SET contact_id   = v_survivor,
           unread_count = v_conv_unread,
           updated_at   = NOW()
     WHERE id = v_conv_survivor;

    -- Re-derive the thread summary from the now-complete message set.
    UPDATE conversations c
       SET last_message_text = lm.content_text,
           last_message_at   = lm.created_at
      FROM (
        SELECT content_text, created_at
          FROM messages
         WHERE conversation_id = v_conv_survivor
         ORDER BY created_at DESC
         LIMIT 1
      ) lm
     WHERE c.id = v_conv_survivor;
  END IF;

  -- ---- every other contact-scoped child --------------------
  -- Unchanged from migration 022; these tables carry no contact-scoped
  -- unique constraint, so a plain re-point is safe.
  UPDATE contact_notes                 SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
  UPDATE deals                         SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
  UPDATE broadcast_recipients          SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
  UPDATE automation_logs               SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
  UPDATE automation_pending_executions SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);

  -- Conflict-guarded for UNIQUE(contact_id, tag_id).
  UPDATE contact_tags ct SET contact_id = v_survivor
    WHERE ct.contact_id = ANY(v_losers)
      AND NOT EXISTS (
        SELECT 1 FROM contact_tags s
        WHERE s.contact_id = v_survivor AND s.tag_id = ct.tag_id
      );
  DELETE FROM contact_tags WHERE contact_id = ANY(v_losers);

  -- Same guard for UNIQUE(contact_id, custom_field_id).
  UPDATE contact_custom_values cv SET contact_id = v_survivor
    WHERE cv.contact_id = ANY(v_losers)
      AND NOT EXISTS (
        SELECT 1 FROM contact_custom_values s
        WHERE s.contact_id = v_survivor AND s.custom_field_id = cv.custom_field_id
      );
  DELETE FROM contact_custom_values WHERE contact_id = ANY(v_losers);

  -- flow_runs has a partial UNIQUE on active runs per contact; move only
  -- non-active ones and let the FK NULL the rest.
  UPDATE flow_runs SET contact_id = v_survivor
    WHERE contact_id = ANY(v_losers) AND status <> 'active';

  DELETE FROM contacts WHERE id = ANY(v_losers);

  RETURN COALESCE(array_length(v_losers, 1), 0);
END;
$$;

ALTER FUNCTION public.merge_contact_group(UUID[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.merge_contact_group(UUID[]) FROM PUBLIC;

-- ------------------------------------------------------------
-- By-phone entry point, now driving the fixed core.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.merge_duplicate_contacts()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_group  RECORD;
  v_merged INTEGER := 0;
BEGIN
  FOR v_group IN
    SELECT array_agg(id ORDER BY created_at ASC, id ASC) AS ids
    FROM contacts
    WHERE phone_normalized <> ''
    GROUP BY account_id, phone_normalized
    HAVING count(*) > 1
  LOOP
    v_merged := v_merged + public.merge_contact_group(v_group.ids);
  END LOOP;

  RETURN v_merged;
END;
$$;

ALTER FUNCTION public.merge_duplicate_contacts() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.merge_duplicate_contacts() FROM PUBLIC;

-- Collapse whatever is mergeable right now (0 on a healthy DB).
SELECT public.merge_duplicate_contacts();

-- ############################################################
-- ##  047_owner_only_settings.sql
-- ############################################################

-- ============================================================
-- 047_owner_only_settings
--
-- Six settings sections move from admin+ to owner-only: Brand,
-- WhatsApp connection, Ad accounts, Team members, API keys, and
-- (client-side only — see below) Appearance.
--
-- Why: the agency runs one deployment for several client accounts.
-- The agency owner holds `owner` on every client account; the
-- client’s own staff hold `admin`. Until now `admin` was the actual
-- ceiling everywhere (RLS policies below, and the RPCs in 018), so a
-- client admin could already write API keys, WhatsApp credentials, or
-- swap the ad account straight from the browser console — a UI-only
-- gate would not have stopped that. This migration moves the real
-- ceiling to `owner` for the tables and RPCs that back those five
-- sections. Appearance is excluded here on purpose: the theme choice
-- lives in each browser’s localStorage
-- (src/components/settings/appearance-panel.tsx), never touches the
-- database, so there is nothing here to restrict — it’s hidden at the
-- UI layer only.
--
-- `accounts` needs a finer tool than a table-wide RLS bump: Deals &
-- currency (not on this list) writes `default_currency` straight from
-- the client (src/components/settings/deals-settings.tsx), so an
-- admin must keep write access to THAT column while losing it on
-- `brand_name` / `logo_url`. Postgres column-level GRANTs do this —
-- same mechanism migration 027 already uses to let any member UPDATE
-- `notifications.read_at` but nothing else.
--
-- LOCAL DEV NOTE: `supabase db reset` re-applies the CLI’s own
-- baseline `GRANT ALL ON ALL TABLES IN SCHEMA public` to
-- authenticated/anon/service_role AFTER replaying every migration —
-- that’s supabase-cli’s own safety net, unrelated to this file, and
-- it silently re-widens the REVOKE/GRANT below back to every column.
-- Production is unaffected: this bundle is pasted into the Supabase
-- Cloud SQL editor once (see docs/deploy/) and nothing runs after it.
-- To test the narrower grant locally after a `db reset`, re-run
-- section 5 below by hand as the last statement.
--
-- Idempotent — safe to re-run.
-- ============================================================

-- ============================================================
-- 1. api_keys — admin+ -> owner
-- ============================================================
DROP POLICY IF EXISTS api_keys_insert ON api_keys;
CREATE POLICY api_keys_insert ON api_keys FOR INSERT
  WITH CHECK (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS api_keys_update ON api_keys;
CREATE POLICY api_keys_update ON api_keys FOR UPDATE
  USING (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS api_keys_delete ON api_keys;
CREATE POLICY api_keys_delete ON api_keys FOR DELETE
  USING (is_account_member(account_id, 'owner'));

-- ============================================================
-- 2. ad_accounts — admin+ -> owner
-- ============================================================
DROP POLICY IF EXISTS ad_accounts_insert ON ad_accounts;
CREATE POLICY ad_accounts_insert ON ad_accounts FOR INSERT
  WITH CHECK (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS ad_accounts_update ON ad_accounts;
CREATE POLICY ad_accounts_update ON ad_accounts FOR UPDATE
  USING (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS ad_accounts_delete ON ad_accounts;
CREATE POLICY ad_accounts_delete ON ad_accounts FOR DELETE
  USING (is_account_member(account_id, 'owner'));

-- Note: ad_campaigns / ad_metrics_daily (manual spend entry) are left
-- at admin+ on purpose — that’s day-to-day Campaigns page work, not a
-- settings-page action, and out of scope here.

-- ============================================================
-- 3. whatsapp_config — admin+ -> owner
-- ============================================================
DROP POLICY IF EXISTS whatsapp_config_insert ON whatsapp_config;
CREATE POLICY whatsapp_config_insert ON whatsapp_config FOR INSERT
  WITH CHECK (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS whatsapp_config_update ON whatsapp_config;
CREATE POLICY whatsapp_config_update ON whatsapp_config FOR UPDATE
  USING (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS whatsapp_config_delete ON whatsapp_config;
CREATE POLICY whatsapp_config_delete ON whatsapp_config FOR DELETE
  USING (is_account_member(account_id, 'owner'));

-- ============================================================
-- 4. account_invitations — admin+ -> owner (select + all)
-- ============================================================
DROP POLICY IF EXISTS account_invitations_select ON account_invitations;
CREATE POLICY account_invitations_select ON account_invitations FOR SELECT
  USING (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS account_invitations_modify ON account_invitations;
CREATE POLICY account_invitations_modify ON account_invitations FOR ALL
  USING (is_account_member(account_id, 'owner'))
  WITH CHECK (is_account_member(account_id, 'owner'));

-- ============================================================
-- 5. accounts — column-level grants
--
-- REVOKE-then-GRANT-a-subset is the only way to let `admin` keep
-- writing `default_currency` (Deals & currency, not owner-only) while
-- losing `brand_name` / `logo_url` (Brand, owner-only). The
-- `accounts_update` row policy (017) still requires admin+ to reach
-- any row at all; this narrows which COLUMNS that gets you.
--
-- brand_name / logo_url become unreachable through the user’s own
-- session entirely — even the owner now writes them through
-- /api/account/brand’s service-role client, not this grant. That
-- route is the only remaining path, which is what makes this a real
-- boundary instead of a UI convenience.
-- ============================================================
REVOKE UPDATE ON accounts FROM authenticated;
GRANT UPDATE (name, default_currency) ON accounts TO authenticated;

-- ============================================================
-- 6. brand-assets storage — admin+ -> owner
-- ============================================================
-- Both names are dropped, not just the old one: this section RENAMES the
-- policies (Admins -> Owners), so on a re-run the old name is already
-- gone and CREATE would fail on the new name still being there. Dropping
-- only the pre-rename name is what made this file non-idempotent, which
-- the deploy bundles explicitly promise it is not.
DROP POLICY IF EXISTS "Admins can upload brand assets" ON storage.objects;
DROP POLICY IF EXISTS "Owners can upload brand assets" ON storage.objects;
CREATE POLICY "Owners can upload brand assets"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'brand-assets'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role = 'owner'
    )
  );

DROP POLICY IF EXISTS "Admins can update brand assets" ON storage.objects;
DROP POLICY IF EXISTS "Owners can update brand assets" ON storage.objects;
CREATE POLICY "Owners can update brand assets"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'brand-assets'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role = 'owner'
    )
  );

DROP POLICY IF EXISTS "Admins can delete brand assets" ON storage.objects;
DROP POLICY IF EXISTS "Owners can delete brand assets" ON storage.objects;
CREATE POLICY "Owners can delete brand assets"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'brand-assets'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role = 'owner'
    )
  );

-- ============================================================
-- 7. Member-management RPCs (018_account_member_rpcs.sql) —
-- admin+ -> owner. CREATE OR REPLACE keeps the same signature and
-- error contract; only the role check changes.
-- ============================================================
CREATE OR REPLACE FUNCTION public.set_member_role(
  p_user_id UUID,
  p_new_role account_role_enum
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'This action requires the account owner'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot change your own role'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to demote an owner'
      USING ERRCODE = '22023';
  END IF;
  IF p_new_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to promote to owner'
      USING ERRCODE = '22023';
  END IF;

  UPDATE profiles
  SET account_role = p_new_role
  WHERE user_id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_account_member(
  p_user_id UUID
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_name TEXT;
  v_target_email TEXT;
  v_new_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'This action requires the account owner'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot remove yourself; transfer ownership or leave the account instead'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role, full_name, email
  INTO v_target_account_id, v_target_role, v_target_name, v_target_email
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Cannot remove the account owner; transfer ownership first'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_target_name, ''), v_target_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner'
  WHERE user_id = p_user_id;

  RETURN v_new_account_id;
END;
$$;

NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  048_brand_display.sql
-- ############################################################

-- ============================================================
-- 048_brand_display.sql
--
-- Brand display mode and logo size options for white-label branding.
-- Allows accounts to configure whether to display logo, text, or both,
-- and select logo display size (sm, md, lg).
-- Also increases brand-assets storage bucket limit to 5 MB for larger logos.
--
-- Idempotent - safe to re-run.
-- ============================================================

-- ============================================================
-- 1. Add brand_display_mode and brand_logo_size columns
-- ============================================================
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS brand_display_mode TEXT DEFAULT 'both';

ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_brand_display_mode_check;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_brand_display_mode_check
  CHECK (brand_display_mode IN ('logo', 'text', 'both'));

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS brand_logo_size TEXT DEFAULT 'sm';

ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_brand_logo_size_check;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_brand_logo_size_check
  CHECK (brand_logo_size IN ('sm', 'md', 'lg'));

-- ============================================================
-- 2. Update brand-assets storage bucket file size limit (5 MB)
-- ============================================================
UPDATE storage.buckets
SET file_size_limit = 5242880
WHERE id = 'brand-assets';

-- ============================================================
-- 3. Reload schema cache for PostgREST
-- ============================================================
NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  049_contact_tasks.sql
-- ############################################################

-- ============================================================
-- 049_contact_tasks.sql
--
-- Scheduled tasks bound to contacts with in-CRM notification on app load.
--
-- Idempotent - safe to re-run.
-- ============================================================

-- ============================================================
-- 1. Create contact_tasks table
-- ============================================================
CREATE TABLE IF NOT EXISTS contact_tasks (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  notes TEXT,
  due_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  notified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contact_tasks_contact
  ON contact_tasks(contact_id);

CREATE INDEX IF NOT EXISTS idx_contact_tasks_account_due
  ON contact_tasks(account_id, due_at)
  WHERE completed_at IS NULL AND notified_at IS NULL;

ALTER TABLE contact_tasks ENABLE ROW LEVEL SECURITY;

-- SELECT for any account member (team members can see task context)
DROP POLICY IF EXISTS contact_tasks_select ON contact_tasks;
CREATE POLICY contact_tasks_select ON contact_tasks FOR SELECT
  USING (is_account_member(account_id));

-- INSERT for agent or higher
DROP POLICY IF EXISTS contact_tasks_insert ON contact_tasks;
CREATE POLICY contact_tasks_insert ON contact_tasks FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent') AND auth.uid() = created_by);

-- UPDATE for creator or admin+
DROP POLICY IF EXISTS contact_tasks_update ON contact_tasks;
CREATE POLICY contact_tasks_update ON contact_tasks FOR UPDATE
  USING (
    is_account_member(account_id) AND
    (created_by = auth.uid() OR is_account_member(account_id, 'admin'))
  );

-- DELETE for creator or admin+
DROP POLICY IF EXISTS contact_tasks_delete ON contact_tasks;
CREATE POLICY contact_tasks_delete ON contact_tasks FOR DELETE
  USING (
    is_account_member(account_id) AND
    (created_by = auth.uid() OR is_account_member(account_id, 'admin'))
  );

-- ============================================================
-- 2. Widen notifications_type_check to include ’task_due’
-- ============================================================
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'deal_assigned', 'task_due'));

-- ============================================================
-- 3. Atomic RPC to process due tasks and create notifications
-- ============================================================
CREATE OR REPLACE FUNCTION process_due_tasks()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_account_id UUID;
  v_count INTEGER := 0;
  v_task RECORD;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT account_id INTO v_account_id
  FROM public.profiles
  WHERE user_id = v_user_id
  LIMIT 1;

  IF v_account_id IS NULL THEN
    RETURN 0;
  END IF;

  FOR v_task IN
    SELECT t.id, t.account_id, t.contact_id, t.conversation_id, t.created_by, t.title, t.notes
    FROM public.contact_tasks t
    WHERE t.account_id = v_account_id
      AND t.created_by = v_user_id
      AND t.due_at <= NOW()
      AND t.completed_at IS NULL
      AND t.notified_at IS NULL
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.contact_tasks
    SET notified_at = NOW(),
        updated_at = NOW()
    WHERE id = v_task.id;

    INSERT INTO public.notifications (
      account_id,
      user_id,
      type,
      conversation_id,
      contact_id,
      actor_user_id,
      title,
      body
    ) VALUES (
      v_task.account_id,
      v_task.created_by,
      'task_due',
      v_task.conversation_id,
      v_task.contact_id,
      NULL,
      v_task.title,
      v_task.notes
    );

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.process_due_tasks() TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  050_calls.sql
-- ############################################################

-- ============================================================
-- 050_calls.sql
--
-- Schema for WhatsApp incoming calls support.
-- Idempotent - safe to re-run.
-- ============================================================

-- ============================================================
-- 1. Widen messages content_type check & add call metadata columns
-- ============================================================

ALTER TABLE messages
  DROP CONSTRAINT IF EXISTS messages_content_type_check;

ALTER TABLE messages
  ADD CONSTRAINT messages_content_type_check
  CHECK (content_type IN (
    'text', 'image', 'document', 'audio', 'video',
    'location', 'template', 'interactive', 'call'
  ));

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS call_outcome TEXT CHECK (call_outcome IS NULL OR call_outcome IN ('accepted', 'missed', 'rejected', 'failed')),
  ADD COLUMN IF NOT EXISTS call_duration_seconds INTEGER;

-- Unique partial index for idempotency on terminal call messages
CREATE UNIQUE INDEX IF NOT EXISTS messages_call_wacid_key
  ON messages(message_id) WHERE content_type = 'call';

-- ============================================================
-- 2. Create call_sessions table (ephemeral live state)
-- ============================================================

CREATE TABLE IF NOT EXISTS call_sessions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  contact_id UUID REFERENCES contacts(id) ON DELETE CASCADE,
  wa_call_id TEXT NOT NULL UNIQUE,
  direction TEXT NOT NULL DEFAULT 'USER_INITIATED' CHECK (direction = 'USER_INITIATED'),
  offer_sdp TEXT NOT NULL,
  answer_sdp TEXT,
  ring_user_ids UUID[] NOT NULL DEFAULT '{}',
  answered_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'ringing' CHECK (status IN ('ringing', 'claimed', 'connected', 'ended', 'rejected', 'failed')),
  end_reason TEXT CHECK (end_reason IS NULL OR end_reason IN ('user_busy', 'timeout', 'rejected', 'hung_up', 'failed', 'cancelled', 'completed', 'rejected_by_agent', 'hung_up_by_agent', 'pre_accept_failed', 'accept_failed', 'accepted', 'missed')),
  duration_seconds INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  answered_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '45 seconds')
);

CREATE INDEX IF NOT EXISTS idx_call_sessions_account_status
  ON call_sessions(account_id, status);

CREATE INDEX IF NOT EXISTS idx_call_sessions_wa_call_id
  ON call_sessions(wa_call_id);

-- Enable RLS
ALTER TABLE call_sessions ENABLE ROW LEVEL SECURITY;

-- Only SELECT policy for authenticated users (writes strictly via service-role)
DROP POLICY IF EXISTS call_sessions_select ON call_sessions;
CREATE POLICY call_sessions_select ON call_sessions FOR SELECT TO authenticated
  USING (
    is_account_member(account_id) AND
    (auth.uid() = ANY(ring_user_ids) OR answered_by = auth.uid())
  );

-- Add to Realtime publication
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'call_sessions'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE call_sessions;
  END IF;
END $$;

-- Atomic update for conversation last message & unread count
CREATE OR REPLACE FUNCTION public.update_conversation_last_message(
  p_conversation_id UUID,
  p_last_message_text TEXT,
  p_last_message_at TIMESTAMPTZ DEFAULT NOW(),
  p_increment_unread BOOLEAN DEFAULT TRUE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.conversations WHERE id = p_conversation_id) THEN
    RETURN;
  END IF;

  UPDATE public.conversations
  SET
    last_message_text = p_last_message_text,
    last_message_at = p_last_message_at,
    unread_count = CASE WHEN p_increment_unread THEN COALESCE(unread_count, 0) + 1 ELSE unread_count END,
    updated_at = NOW()
  WHERE id = p_conversation_id;
END;
$$;

-- Restrict RPC execution strictly to service-role (webhook internal helper)
REVOKE EXECUTE ON FUNCTION public.update_conversation_last_message(UUID, TEXT, TIMESTAMPTZ, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_conversation_last_message(UUID, TEXT, TIMESTAMPTZ, BOOLEAN) TO service_role;

-- ############################################################
-- ##  051_account_appearance.sql
-- ############################################################

-- ============================================================
-- 051_account_appearance.sql
--
-- Account-wide appearance (accent theme + light/dark mode). Previously
-- each user’s choice lived in their own browser’s localStorage only
-- (see src/hooks/use-theme.tsx) — this adds a shared default on the
-- account row so the owner’s pick becomes what every member sees.
--
-- Write access
--   These columns are deliberately left OUT of the `GRANT UPDATE
--   (name, default_currency) ON accounts TO authenticated` from
--   migration 047 — no GRANT statement here means `authenticated`
--   cannot write them at all, session or not. The only path is
--   PUT /api/account/appearance, which is owner-gated
--   (requireRole(’owner’)) and writes through the service-role client,
--   the same shape as /api/account/brand for brand_name / logo_url.
--
-- Read access is unaffected: accounts_update is the only revoked verb,
-- so accounts_select (`is_account_member(id)`) already lets every
-- member read these two columns, which is what lets everyone’s
-- session pick up the owner’s choice.
--
-- Idempotent — safe to re-run.
-- ============================================================

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS theme TEXT NOT NULL DEFAULT 'violet';

ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_theme_check;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_theme_check
  CHECK (theme IN ('violet', 'emerald', 'cobalt', 'amber', 'rose'));

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'dark';

ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_mode_check;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_mode_check
  CHECK (mode IN ('light', 'dark'));

NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  052_revoke_public_execute.sql
-- ############################################################

-- ============================================================
-- 052_revoke_public_execute
--
-- Cierra P0-SEC-05: ninguna función SECURITY DEFINER queda con
-- EXECUTE para PUBLIC.
--
-- EL PROBLEMA
--
-- Postgres concede EXECUTE a PUBLIC en toda función nueva, sin que
-- nadie lo escriba. Una función SECURITY DEFINER, por definición,
-- corre con los privilegios de su dueño y **se salta RLS** — es su
-- razón de ser. Las dos cosas juntas significan que cada función de
-- este esquema que nadie revocó a mano es una escritura sin RLS
-- accesible con la clave `anon`, la misma que viaja en el bundle del
-- navegador y es pública por diseño.
--
-- No es teórico. Medido contra el stack local, antes de esta
-- migración, con solo la clave anon y sin sesión alguna:
--
--   POST /rest/v1/rpc/record_webhook_failure
--     {"endpoint_id":"<uuid>","max_failures":1}
--   → HTTP 204, y el endpoint pasa de is_active=true a false.
--
-- Es decir: cualquiera desactiva el webhook de cualquier inquilino
-- con una petición. `claim_ai_reply_slot` es del mismo tipo — agota
-- el presupuesto de auto-respuesta de una conversación ajena — y su
-- identificador es justo el que ahora viaja en la URL del inbox
-- (/inbox/<conversationId>, P0-BUG-04), así que basta un enlace
-- compartido o una captura.
--
-- CORRECCIÓN AL PLAN
--
-- La tarea decía «revocar EXECUTE a PUBLIC» y nombraba cinco
-- funciones. Ambas cosas se quedan cortas, comprobado contra
-- pg_proc:
--
--   1. Son ONCE las funciones SECURITY DEFINER con EXECUTE para
--      PUBLIC, no cinco.
--   2. Revocar solo a PUBLIC no basta. `pg_default_acl` muestra que
--      en el esquema public hay ALTER DEFAULT PRIVILEGES que conceden
--      EXECUTE directamente a `anon` y `authenticated`. Una concesión
--      directa sobrevive a REVOKE ... FROM PUBLIC. Por eso aquí se
--      revoca a los tres y se vuelve a conceder solo lo necesario.
--
-- CRITERIO
--
-- Cada función recupera exactamente el rol que la llama de verdad,
-- verificado contra el código, no supuesto:
--
--   service_role  → la llama el servidor (cliente service-role).
--   authenticated → la llama el navegador con sesión.
--   (ninguno)     → solo la invoca un trigger o otra función
--                   SECURITY DEFINER, y ahí el usuario efectivo es el
--                   dueño (postgres), que no necesita concesión.
--
-- Nota sobre triggers: Postgres comprueba EXECUTE al CREAR el
-- trigger, no al dispararlo, y PostgREST no expone funciones que
-- devuelven `trigger`. Revocarlas no las rompe; se verifica
-- ejercitándolas, no razonando sobre ellas.
--
-- Idempotente — seguro de reejecutar.
-- ============================================================

-- ============================================================
-- 1. SERVIDOR (service_role)
-- ============================================================

-- src/lib/ai/auto-reply.ts:165 — cliente service-role.
REVOKE ALL ON FUNCTION public.claim_ai_reply_slot(uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ai_reply_slot(uuid, integer)
  TO service_role;

-- src/lib/webhooks/deliver.ts:151 — cliente service-role.
REVOKE ALL ON FUNCTION public.record_webhook_failure(uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_webhook_failure(uuid, integer)
  TO service_role;

-- ============================================================
-- 2. NAVEGADOR CON SESIÓN (authenticated)
-- ============================================================

-- src/components/presence/presence-heartbeat.tsx:59 — el latido de
-- presencia sale del navegador. La función ya se defiende sola
-- (RAISE 42501 si auth.uid() es NULL), y eso no cambia: es defensa en
-- profundidad, no un sustituto de la concesión.
REVOKE ALL ON FUNCTION public.touch_presence(text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.touch_presence(text)
  TO authenticated;

-- src/hooks/use-unread-notifications.ts:25 — el navegador dispara el
-- barrido de tareas vencidas. Acota por la cuenta del propio llamante.
REVOKE ALL ON FUNCTION public.process_due_tasks()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.process_due_tasks()
  TO authenticated;

-- ============================================================
-- 3. PREDICADO DE RLS
-- ============================================================

-- `is_account_member` es distinto y merece explicación, porque aquí
-- `anon` SÍ conserva EXECUTE.
--
-- 120 políticas RLS de este esquema lo invocan con rol `{public}`, es
-- decir aplicables a cualquier rol, `anon` incluido. Cuando una
-- política llama a una función, Postgres comprueba EXECUTE contra el
-- rol que consulta. Sin concesión, una consulta anónima contra
-- cualquiera de esas 120 tablas dejaría de devolver cero filas y
-- pasaría a fallar con «permission denied for function».
--
-- Y no se gana nada a cambio: la función es un predicado puro que
-- pregunta si auth.uid() pertenece a la cuenta. Sin sesión, auth.uid()
-- es NULL, ninguna fila de profiles casa y devuelve false siempre. No
-- filtra si la cuenta existe, ni quién la compone — no sirve de
-- oráculo. Se revoca PUBLIC (que es lo que pide la tarea) y se
-- conceden los roles reales de forma explícita.
REVOKE ALL ON FUNCTION public.is_account_member(uuid, account_role_enum)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_account_member(uuid, account_role_enum)
  TO anon, authenticated, service_role;

-- ============================================================
-- 4. SOLO PARA TRIGGERS O USO INTERNO
--
-- Nadie las llama por RPC. `_bcast_bump` y
-- `recompute_broadcast_counts` se invocan desde dentro de
-- `broadcast_recipient_aggregate_trigger`, que es SECURITY DEFINER:
-- allí el usuario efectivo es postgres y la concesión sobra.
-- ============================================================

REVOKE ALL ON FUNCTION public._bcast_bump(uuid, text, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.recompute_broadcast_counts(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.broadcast_recipient_aggregate_trigger()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_conversation_assigned()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_deal_assigned()
  FROM PUBLIC, anon, authenticated;

-- ============================================================
-- 5. LAS QUE YA ESTABAN BIEN — se reafirma la revocación a anon
--
-- Estas ya tenían REVOKE ... FROM PUBLIC en su migración original, así
-- que la tarea las daba por cerradas. En producción lo están. Se
-- repiten aquí por dos razones: el seed de desarrollo las volvía a
-- abrir con un GRANT ALL ON ALL FUNCTIONS (corregido en el mismo
-- commit), y una concesión directa a `anon` desde ALTER DEFAULT
-- PRIVILEGES sobreviviría igualmente al REVOKE de PUBLIC. Reafirmarlo
-- es idempotente y deja el invariante comprobable de un vistazo.
-- ============================================================

REVOKE ALL ON FUNCTION public.merge_contact_group(uuid[])
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.merge_duplicate_contacts()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.merge_duplicate_conversations()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.increment_automation_execution_count(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_automation_execution_count(uuid)
  TO service_role;
REVOKE ALL ON FUNCTION public.increment_flow_execution_count(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_flow_execution_count(uuid)
  TO service_role;
REVOKE ALL ON FUNCTION public.increment_tracked_link_clicks(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_tracked_link_clicks(uuid)
  TO service_role;
REVOKE ALL ON FUNCTION public.update_conversation_last_message(uuid, text, timestamptz, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_conversation_last_message(uuid, text, timestamptz, boolean)
  TO service_role;

-- Invitaciones: `peek_invitation` es la única que `anon` debe poder
-- llamar — ocurre antes de que exista sesión (/join/[token]).
REVOKE ALL ON FUNCTION public.peek_invitation(text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peek_invitation(text)
  TO anon, authenticated;

REVOKE ALL ON FUNCTION public.redeem_invitation(text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(text)
  TO authenticated;

-- Gestión de miembros: siempre con sesión.
REVOKE ALL ON FUNCTION public.remove_account_member(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_account_member(uuid)
  TO authenticated;

REVOKE ALL ON FUNCTION public.set_member_role(uuid, account_role_enum)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_member_role(uuid, account_role_enum)
  TO authenticated;

REVOKE ALL ON FUNCTION public.transfer_account_ownership(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_account_ownership(uuid)
  TO authenticated;

-- ############################################################
-- ##  053_schema_release.sql
-- ############################################################

-- ============================================================
-- 053_schema_release
--
-- Un registro de qué se ha aplicado en cada proyecto (P0-SEC-07).
--
-- EL PROBLEMA
--
-- En este montaje no hay migration runner: los bundles de
-- docs/deploy/ se pegan a mano en el editor SQL de Supabase, y hasta
-- ahora NADA anotaba que se hubieran corrido. La única forma de
-- responder a «¿qué le falta a este cliente?» era mirar el esquema y
-- deducirlo — y deducir tiene un punto ciego: solo ve lo que dejó
-- rastro.
--
-- Ese punto ciego ya costó dos hallazgos reales en esta misma tanda
-- (P0-SEC-06): la migración 034 no tenía bundle propio, así que un
-- proyecto migrado release a release podía no tenerla; y
-- `check-applied.sql` ni siquiera la miraba. Ninguna de las dos cosas
-- era visible sin ir a leer el catálogo a mano.
--
-- QUÉ REGISTRA, Y POR QUÉ ASÍ
--
-- Una fila por MIGRACIÓN, no por bundle. Los bundles se solapan a
-- propósito —`full-install.sql` contiene las 53, `inbox-dedup.sql`
-- contiene de la 022 a la 036— así que registrar por bundle haría
-- imposible responder «¿tiene la 034?» sin saberse de memoria qué
-- contiene cada archivo. Registrando por migración, los dos caminos
-- convergen en el mismo hecho.
--
-- `applied_at` es el de la PRIMERA aplicación: el INSERT lleva
-- ON CONFLICT DO NOTHING, así que reejecutar un bundle no duplica
-- filas ni reescribe la fecha. Cuándo se aplicó por primera vez es el
-- dato con valor forense; cuándo se repitió, no.
--
-- ESTO NO SUSTITUYE A MIRAR EL ESQUEMA
--
-- Es un registro de lo que alguien DIJO que corrió; el catálogo es la
-- verdad de lo que hay. Pueden discrepar —un editor que corta el
-- script a la mitad deja la mitad de los objetos y la fila igual— y
-- `check-applied.sql` enseña las dos columnas juntas justo para que la
-- discrepancia salte a la vista en vez de esconderse.
--
-- Idempotente — seguro de reejecutar.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.schema_release (
  -- El número de la migración, tal como se llama en
  -- supabase/migrations/ (’034’, ’052’). TEXT y no INT para conservar
  -- los ceros a la izquierda: ’034’ ordena y se lee igual que el
  -- nombre del archivo, y ’34’ no.
  version TEXT PRIMARY KEY,
  -- Qué archivo la trajo. Con los bundles solapados, saber si una
  -- migración entró por `full-install.sql` o por su release suelta
  -- explica muchas discrepancias.
  bundle TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Quién la corrió. En el editor de Supabase será `postgres`; en un
  -- `db reset` local, también. Sirve para distinguir una aplicación
  -- manual de una automatizada el día que exista un runner.
  applied_by TEXT NOT NULL DEFAULT current_user
);

COMMENT ON TABLE public.schema_release IS
  'Registro de migraciones aplicadas. Una fila por migracion, no por bundle. Ver docs/deploy/README.md.';

-- No son datos de inquilino: es metadato del despliegue. Nadie que
-- llegue por PostgREST tiene por qué leerlo — enumerar qué parches
-- lleva un proyecto es justo lo que ayuda a quien busca uno que falte.
--
-- RLS activada sin ninguna politica: `anon` y `authenticated` obtienen
-- cero filas, `service_role` y `postgres` la ven entera. Los REVOKE
-- son explicitos por la misma razon que en la 052 — los privilegios
-- por defecto del esquema conceden a anon y authenticated al crear.
ALTER TABLE public.schema_release ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.schema_release FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.schema_release TO service_role;

-- ============================================================
-- Relleno retroactivo
--
-- Un proyecto que ya está al día no debe aparecer como si no tuviera
-- nada: eso convertiría el registro en ruido desde el primer día y
-- nadie volvería a mirarlo.
--
-- Se registra cada migración cuya huella se pueda comprobar en el
-- catálogo AHORA MISMO. No se da por hecho: si el objeto no está, la
-- fila no se escribe, y `check-applied.sql` lo señalará. Se marcan
-- como venidas de `full-install.sql` porque es lo único que se puede
-- afirmar con honestidad — no sabemos qué archivo las trajo.
-- ============================================================

INSERT INTO public.schema_release (version, bundle, applied_by)
SELECT v.version, 'docs/deploy/full-install.sql', 'backfill-053'
FROM (VALUES
  ('022', to_regclass('public.idx_contacts_account_phone_normalized') IS NOT NULL),
  ('036', to_regclass('public.idx_conversations_account_contact') IS NOT NULL),
  ('037', to_regclass('public.ad_campaigns') IS NOT NULL),
  ('040', to_regclass('public.tracked_links') IS NOT NULL),
  ('043', EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'accounts' AND column_name = 'brand_name')),
  ('044', EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'whatsapp_config' AND column_name = 'meta_app_id')),
  ('048', EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'accounts' AND column_name = 'brand_display_mode')),
  ('049', to_regclass('public.contact_tasks') IS NOT NULL),
  ('050', to_regclass('public.call_sessions') IS NOT NULL),
  ('051', EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'accounts' AND column_name = 'theme')),
  ('034', EXISTS (SELECT 1 FROM pg_trigger t
                  JOIN pg_class c ON c.oid = t.tgrelid
                  JOIN pg_namespace n ON n.oid = c.relnamespace
                  WHERE NOT t.tgisinternal AND n.nspname = 'public'
                    AND c.relname = 'profiles'
                    AND t.tgname = 'enforce_profile_privilege_columns')),
  ('052', NOT EXISTS (SELECT 1 FROM pg_proc p
                      JOIN pg_namespace n ON n.oid = p.pronamespace
                      WHERE n.nspname = 'public' AND p.prosecdef
                        AND has_function_privilege('public', p.oid, 'EXECUTE')))
) AS v(version, present)
WHERE v.present
ON CONFLICT (version) DO NOTHING;

-- Y la propia 053, que por definición acaba de aplicarse.
INSERT INTO public.schema_release (version, bundle)
VALUES ('053', 'docs/deploy/schema-release.sql')
ON CONFLICT (version) DO NOTHING;

-- ############################################################
-- ##  054_inbox_read_state.sql
-- ############################################################

-- Shared inbox receipts. Message identity, rather than provider timestamps,
-- bounds acknowledgements; a concurrent/new/backdated message stays unread.
BEGIN;
SET LOCAL lock_timeout = '10s';
-- Acquire both table locks without waiting: a partial lock acquisition must
-- not deadlock an ingress/receipt already holding the other table. Abort this
-- migration harmlessly if busy; retry in the agreed maintenance window.
LOCK TABLE public.conversations, public.messages IN ACCESS EXCLUSIVE MODE NOWAIT;

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS inbox_unread boolean NOT NULL DEFAULT false;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS unread_revision bigint NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_messages_inbox_pending ON public.messages(conversation_id, id) WHERE inbox_unread;
CREATE INDEX IF NOT EXISTS idx_messages_inbound_delivery ON public.messages(conversation_id, message_id) WHERE sender_type = 'customer' AND message_id IS NOT NULL;

-- Preserve the old aggregate once. The precise historical read identities are
-- unknowable; choose the latest N eligible rows without claiming read times.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.schema_release WHERE version = '054') THEN
    IF EXISTS (
      SELECT 1 FROM public.conversations c WHERE coalesce(c.unread_count, 0) < 0
        OR coalesce(c.unread_count, 0) > (
          SELECT count(*) FROM public.messages m WHERE m.conversation_id = c.id
            AND m.sender_type = 'customer'
            AND (m.content_type <> 'call' OR m.call_outcome = 'missed')
        )
    ) THEN
      RAISE EXCEPTION '054: unread counters cannot be reconciled with eligible history; investigate before migrating';
    END IF;
    WITH ranked AS (
      SELECT m.id, c.unread_count,
        row_number() OVER (PARTITION BY m.conversation_id ORDER BY m.created_at DESC, m.id DESC) AS n
      FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
      WHERE m.sender_type = 'customer' AND (m.content_type <> 'call' OR m.call_outcome = 'missed')
    )
    UPDATE public.messages m SET inbox_unread = true FROM ranked r
      WHERE m.id = r.id AND r.n <= coalesce(r.unread_count, 0);
    UPDATE public.conversations SET unread_count = coalesce(unread_count, 0);
  END IF;
END $$;
ALTER TABLE public.conversations ALTER COLUMN unread_count SET NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.conversations'::regclass AND conname='conversations_unread_nonnegative') THEN
    ALTER TABLE public.conversations ADD CONSTRAINT conversations_unread_nonnegative CHECK (unread_count >= 0);
  END IF;
END $$;

-- Invoker guards distinguish direct API writes from the narrowly granted
-- SECURITY DEFINER receipt/aggregate functions. No caller-controlled GUC bypass.
CREATE OR REPLACE FUNCTION public.guard_inbox_aggregate() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated', 'service_role') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.unread_count := 0;
      NEW.unread_revision := 0;
    ELSE
      -- Legacy clients/webhooks may still send zero or a stale N+1. Ignore
      -- just these fields so unrelated preview/status updates keep working.
      NEW.unread_count := OLD.unread_count;
      NEW.unread_revision := OLD.unread_revision;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_inbox_aggregate ON public.conversations;
CREATE TRIGGER guard_inbox_aggregate BEFORE INSERT OR UPDATE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.guard_inbox_aggregate();

CREATE OR REPLACE FUNCTION public.guard_inbox_message_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated', 'service_role') AND
    (NEW.inbox_unread IS DISTINCT FROM OLD.inbox_unread OR
     NEW.conversation_id IS DISTINCT FROM OLD.conversation_id OR
     NEW.sender_type IS DISTINCT FROM OLD.sender_type OR
     NEW.content_type IS DISTINCT FROM OLD.content_type OR
     NEW.call_outcome IS DISTINCT FROM OLD.call_outcome) THEN
    RAISE EXCEPTION 'Use the inbox receipt operation for protected message state' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_inbox_message_update ON public.messages;
CREATE TRIGGER guard_inbox_message_update BEFORE UPDATE ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.guard_inbox_message_update();

CREATE OR REPLACE FUNCTION public.prepare_inbox_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- All ingress and receipt operations take this same lock first. NO KEY
  -- UPDATE also avoids conflicting with the message FK’s key-share lock.
  PERFORM 1 FROM public.conversations WHERE id = NEW.conversation_id FOR NO KEY UPDATE;
  IF NEW.sender_type = 'customer' AND NEW.message_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.messages m WHERE m.conversation_id = NEW.conversation_id
      AND m.sender_type = 'customer' AND m.message_id = NEW.message_id AND m.id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'Inbound delivery already persisted' USING ERRCODE = '23505';
  END IF;
  NEW.inbox_unread := NEW.sender_type = 'customer'
    AND (NEW.content_type <> 'call' OR coalesce(NEW.call_outcome = 'missed', false));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS prepare_inbox_message ON public.messages;
CREATE TRIGGER prepare_inbox_message BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.prepare_inbox_message();

-- Statement transition tables make a batch receipt one aggregate write, not
-- one UPDATE per message. Status/reaction edits and idempotent receipts write none.
CREATE OR REPLACE FUNCTION public.apply_inbox_message_delta() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    FOR r IN SELECT conversation_id, count(*) AS delta FROM new_rows WHERE inbox_unread GROUP BY conversation_id ORDER BY conversation_id LOOP
      UPDATE public.conversations SET unread_count = unread_count + r.delta,
        unread_revision = unread_revision + 1 WHERE id = r.conversation_id;
    END LOOP;
  ELSIF TG_OP = 'DELETE' THEN
    FOR r IN SELECT conversation_id, -count(*) AS delta FROM old_rows WHERE inbox_unread GROUP BY conversation_id ORDER BY conversation_id LOOP
      UPDATE public.conversations SET unread_count = unread_count + r.delta,
        unread_revision = unread_revision + 1 WHERE id = r.conversation_id;
    END LOOP;
  ELSE
    FOR r IN SELECT conversation_id, sum(delta) AS delta FROM (
      SELECT conversation_id, 1 AS delta FROM new_rows WHERE inbox_unread
      UNION ALL SELECT conversation_id, -1 AS delta FROM old_rows WHERE inbox_unread
    ) d GROUP BY conversation_id HAVING sum(delta) <> 0 ORDER BY conversation_id LOOP
      UPDATE public.conversations SET unread_count = unread_count + r.delta,
        unread_revision = unread_revision + 1 WHERE id = r.conversation_id;
    END LOOP;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS inbox_message_insert ON public.messages;
DROP TRIGGER IF EXISTS inbox_message_update ON public.messages;
DROP TRIGGER IF EXISTS inbox_message_delete ON public.messages;
CREATE TRIGGER inbox_message_insert AFTER INSERT ON public.messages REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.apply_inbox_message_delta();
CREATE TRIGGER inbox_message_update AFTER UPDATE ON public.messages REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.apply_inbox_message_delta();
CREATE TRIGGER inbox_message_delete AFTER DELETE ON public.messages REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.apply_inbox_message_delta();

CREATE OR REPLACE FUNCTION public.acknowledge_inbox_messages(p_conversation_id uuid, p_message_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.conversations;
BEGIN
  SELECT * INTO c FROM public.conversations WHERE id = p_conversation_id FOR NO KEY UPDATE;
  IF NOT FOUND OR NOT public.is_account_member(c.account_id, 'agent') THEN
    RAISE EXCEPTION 'Conversation not available for acknowledgement' USING ERRCODE = '42501';
  END IF;
  IF p_message_ids IS NULL OR cardinality(p_message_ids) > 500 OR array_position(p_message_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Expected at most 500 message IDs' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.messages WHERE id = ANY(p_message_ids) AND conversation_id <> p_conversation_id) THEN
    RAISE EXCEPTION 'Message does not belong to conversation' USING ERRCODE = '22023';
  END IF;
  UPDATE public.messages SET inbox_unread = false
    WHERE conversation_id = p_conversation_id AND id = ANY(p_message_ids) AND inbox_unread;
  SELECT * INTO c FROM public.conversations WHERE id = p_conversation_id;
  -- Missing/deleted IDs are terminal too. Retrying an already committed batch
  -- returns the same acknowledgement without touching any row.
  RETURN jsonb_build_object('acknowledged_ids', p_message_ids,
    'conversation_id', c.id, 'unread_count', c.unread_count, 'unread_revision', c.unread_revision);
END $$;
REVOKE ALL ON FUNCTION public.acknowledge_inbox_messages(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acknowledge_inbox_messages(uuid, uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION public.prepare_inbox_message() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_inbox_message_delta() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_inbox_message_update() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_inbox_aggregate() FROM PUBLIC, anon, authenticated;

-- Preserve the old signature for old application instances. Message INSERT
-- now owns the count, including missed-call eligibility.
CREATE OR REPLACE FUNCTION public.update_conversation_last_message(
  p_conversation_id uuid, p_last_message_text text,
  p_last_message_at timestamptz DEFAULT now(), p_increment_unread boolean DEFAULT true
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.conversations SET last_message_text = p_last_message_text,
    last_message_at = p_last_message_at, updated_at = now() WHERE id = p_conversation_id;
END $$;
REVOKE ALL ON FUNCTION public.update_conversation_last_message(uuid, text, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_conversation_last_message(uuid, text, timestamptz, boolean) TO service_role;


-- Merges lock all parents before moving message rows. Counts now travel with
-- receipts; recompute from those receipts instead of a pre-lock SUM.
CREATE OR REPLACE FUNCTION public.merge_duplicate_conversations()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_group    RECORD;
  v_survivor UUID;
  v_losers   UUID[];
  v_all      UUID[];
  v_merged   INTEGER := 0;
BEGIN
  FOR v_group IN
    SELECT account_id,
           contact_id,
           array_agg(id ORDER BY created_at ASC, id ASC) AS ids,
           COALESCE(SUM(unread_count), 0)                AS total_unread
    FROM conversations
    GROUP BY account_id, contact_id
    HAVING count(*) > 1
  LOOP
    PERFORM 1 FROM public.conversations WHERE id = ANY(v_group.ids) ORDER BY id FOR NO KEY UPDATE;
    v_all      := v_group.ids;
    v_survivor := v_all[1];
    v_losers   := v_all[2:array_length(v_all, 1)];

    -- Re-point every conversation-scoped child from the losers onto
    -- the survivor. None of these carry a conversation-scoped unique
    -- constraint (message_id is intentionally non-unique — see
    -- migration 009), so a plain UPDATE is safe. Doing this BEFORE the
    -- delete is what saves the ON DELETE CASCADE children (messages,
    -- message_reactions, notifications) from being removed with the
    -- loser conversations.
    UPDATE messages          SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE message_reactions SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE deals             SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE flow_runs         SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE notifications     SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);
    UPDATE ai_usage_log      SET conversation_id = v_survivor WHERE conversation_id = ANY(v_losers);

    -- Roll the merged unread counts onto the survivor and re-derive
    -- its last-message summary from the now-complete message set, so
    -- the surviving thread reflects the full history.
    UPDATE conversations c
    SET unread_count      = (SELECT count(*) FROM public.messages WHERE conversation_id = v_survivor AND inbox_unread),
        last_message_text = lm.content_text,
        last_message_at   = lm.created_at,
        updated_at        = NOW()
    FROM (
      SELECT content_text, created_at
      FROM messages
      WHERE conversation_id = v_survivor
      ORDER BY created_at DESC
      LIMIT 1
    ) lm
    WHERE c.id = v_survivor;

    -- Survivor may have no messages at all (edge case). Still fold in
    -- the merged unread count in that case.
    UPDATE conversations
    SET unread_count = (SELECT count(*) FROM public.messages WHERE conversation_id = v_survivor AND inbox_unread),
        updated_at   = NOW()
    WHERE id = v_survivor
      AND NOT EXISTS (SELECT 1 FROM messages WHERE conversation_id = v_survivor);

    DELETE FROM conversations WHERE id = ANY(v_losers);

    v_merged := v_merged + COALESCE(array_length(v_losers, 1), 0);
  END LOOP;

  RETURN v_merged;
END;
$$;
REVOKE ALL ON FUNCTION public.merge_duplicate_conversations() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.merge_contact_group(p_ids UUID[])
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_all           UUID[];
  v_survivor      UUID;
  v_losers        UUID[];
  v_accounts      INTEGER;
  v_conv_survivor UUID;
  v_conv_unread   INTEGER;
BEGIN
  -- Oldest first: the survivor is the row every other write path already
  -- converges on (see findOrCreateConversation’s `order by created_at`).
  SELECT array_agg(id ORDER BY created_at ASC, id ASC)
    INTO v_all
    FROM contacts
   WHERE id = ANY(p_ids);

  IF v_all IS NULL OR array_length(v_all, 1) < 2 THEN
    RETURN 0;
  END IF;

  -- Refuse to merge across tenants. Nothing should ever call this with a
  -- mixed set, and silently collapsing two accounts’ contacts would be
  -- an unrecoverable tenancy breach — fail loudly instead.
  SELECT count(DISTINCT account_id) INTO v_accounts
    FROM contacts WHERE id = ANY(v_all);
  IF v_accounts > 1 THEN
    RAISE EXCEPTION 'merge_contact_group: refusing to merge contacts across % accounts', v_accounts;
  END IF;

  v_survivor := v_all[1];
  v_losers   := v_all[2:array_length(v_all, 1)];

  PERFORM 1 FROM public.conversations WHERE contact_id = ANY(v_all) ORDER BY id FOR NO KEY UPDATE;

  -- ---- conversations ---------------------------------------
  -- This block is the whole point of the migration. Re-pointing the
  -- losers’ conversations directly at the survivor violates
  -- idx_conversations_account_contact as soon as the group holds two,
  -- so collapse them into a single conversation FIRST, then move that
  -- one. Children are re-pointed before the delete so the cascade
  -- never takes a message with it.
  SELECT id INTO v_conv_survivor
    FROM conversations
   WHERE contact_id = ANY(v_all)
   ORDER BY created_at ASC, id ASC
   LIMIT 1;

  IF v_conv_survivor IS NOT NULL THEN
    SELECT COALESCE(SUM(unread_count), 0) INTO v_conv_unread
      FROM conversations WHERE contact_id = ANY(v_all);

    UPDATE messages          SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE message_reactions SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE deals             SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE flow_runs         SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE notifications     SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);
    UPDATE ai_usage_log      SET conversation_id = v_conv_survivor WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor);

    DELETE FROM conversations WHERE contact_id = ANY(v_all) AND id <> v_conv_survivor;

    -- One conversation left in the group: now the re-point is safe.
    UPDATE conversations
       SET contact_id   = v_survivor,
           unread_count = (SELECT count(*) FROM public.messages WHERE conversation_id = v_conv_survivor AND inbox_unread),
           updated_at   = NOW()
     WHERE id = v_conv_survivor;

    -- Re-derive the thread summary from the now-complete message set.
    UPDATE conversations c
       SET last_message_text = lm.content_text,
           last_message_at   = lm.created_at
      FROM (
        SELECT content_text, created_at
          FROM messages
         WHERE conversation_id = v_conv_survivor
         ORDER BY created_at DESC
         LIMIT 1
      ) lm
     WHERE c.id = v_conv_survivor;
  END IF;

  -- ---- every other contact-scoped child --------------------
  -- Unchanged from migration 022; these tables carry no contact-scoped
  -- unique constraint, so a plain re-point is safe.
  UPDATE contact_notes                 SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
  UPDATE deals                         SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
  UPDATE broadcast_recipients          SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
  UPDATE automation_logs               SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);
  UPDATE automation_pending_executions SET contact_id = v_survivor WHERE contact_id = ANY(v_losers);

  -- Conflict-guarded for UNIQUE(contact_id, tag_id).
  UPDATE contact_tags ct SET contact_id = v_survivor
    WHERE ct.contact_id = ANY(v_losers)
      AND NOT EXISTS (
        SELECT 1 FROM contact_tags s
        WHERE s.contact_id = v_survivor AND s.tag_id = ct.tag_id
      );
  DELETE FROM contact_tags WHERE contact_id = ANY(v_losers);

  -- Same guard for UNIQUE(contact_id, custom_field_id).
  UPDATE contact_custom_values cv SET contact_id = v_survivor
    WHERE cv.contact_id = ANY(v_losers)
      AND NOT EXISTS (
        SELECT 1 FROM contact_custom_values s
        WHERE s.contact_id = v_survivor AND s.custom_field_id = cv.custom_field_id
      );
  DELETE FROM contact_custom_values WHERE contact_id = ANY(v_losers);

  -- flow_runs has a partial UNIQUE on active runs per contact; move only
  -- non-active ones and let the FK NULL the rest.
  UPDATE flow_runs SET contact_id = v_survivor
    WHERE contact_id = ANY(v_losers) AND status <> 'active';

  DELETE FROM contacts WHERE id = ANY(v_losers);

  RETURN COALESCE(array_length(v_losers, 1), 0);
END;
$$;
REVOKE ALL ON FUNCTION public.merge_contact_group(uuid[]) FROM PUBLIC, anon, authenticated;

INSERT INTO public.schema_release(version, bundle) VALUES ('054', 'docs/deploy/inbox-read-state.sql') ON CONFLICT DO NOTHING;
COMMIT;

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
-- ##  059_call_integrity.sql
-- ############################################################

-- Preserve the line which received the event, even if the company reconnects WhatsApp.
ALTER TABLE public.call_sessions
  ADD COLUMN phone_number_id text,
  ADD COLUMN outcome text CHECK (outcome IN ('accepted', 'missed', 'rejected', 'failed')),
  ADD COLUMN pre_accepted_at timestamptz,
  ADD COLUMN accept_started_at timestamptz,
  ADD COLUMN hangup_started_at timestamptz,
  -- Meta confirmed that the other party and the business are on the call.
  ADD COLUMN connected_at timestamptz,
  ADD COLUMN outgoing_sdp_answer text,
  -- Heartbeat of the browser holding the call.
  ADD COLUMN last_seen_at timestamptz;

UPDATE public.call_sessions AS s
SET phone_number_id = c.phone_number_id
FROM public.whatsapp_config AS c
WHERE c.account_id = s.account_id;

-- Finalize once with the call history in the same transaction. A terminate
-- arriving ahead of connect leaves a tombstone that a late offer cannot revive.
CREATE FUNCTION public.finish_whatsapp_call(
  p_account uuid, p_line text, p_call text, p_conversation uuid,
  p_contact uuid, p_duration integer, p_at timestamptz,
  p_signal text, p_direction text DEFAULT 'USER_INITIATED'
)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  s public.call_sessions;
  v_outcome text;
  v_message uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_config
    WHERE account_id = p_account AND phone_number_id = p_line
  ) THEN RETURN NULL; END IF;
  IF p_conversation IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account AND contact_id = p_contact
  ) THEN RETURN NULL; END IF;

  INSERT INTO public.call_sessions
    (account_id, phone_number_id, wa_call_id, conversation_id, contact_id,
     offer_sdp, status, expires_at, direction)
  VALUES (p_account, p_line, p_call, p_conversation, p_contact, '', 'ended', p_at, p_direction)
  ON CONFLICT (wa_call_id) DO NOTHING;

  SELECT * INTO s FROM public.call_sessions
  WHERE account_id = p_account AND phone_number_id = p_line AND wa_call_id = p_call
  FOR UPDATE;
  IF NOT FOUND OR s.outcome IS NOT NULL OR s.direction <> p_direction THEN RETURN NULL; END IF;

  v_outcome := CASE
    -- Meta also reports COMPLETED for calls nobody picked up. Only a
    -- duration or a confirmed connection proves that the call took place.
    WHEN p_duration > 0 OR s.connected_at IS NOT NULL THEN 'accepted'
    WHEN p_signal = 'rejected' OR s.end_reason IN ('rejected', 'rejected_by_agent') THEN 'rejected'
    WHEN s.direction = 'BUSINESS_INITIATED' THEN 'failed'
    ELSE 'missed'
  END;

  UPDATE public.call_sessions SET
    status = CASE WHEN v_outcome = 'rejected' THEN 'rejected'
                  WHEN v_outcome = 'failed' THEN 'failed' ELSE 'ended' END,
    outcome = v_outcome, ended_at = p_at,
    -- Keep the technical cause of a missed call for diagnosis.
    end_reason = CASE WHEN s.end_reason IN ('pre_accept_failed', 'accept_failed') THEN s.end_reason ELSE v_outcome END,
    duration_seconds = p_duration, offer_sdp = '', answer_sdp = NULL, outgoing_sdp_answer = NULL
  WHERE id = s.id;

  IF s.conversation_id IS NOT NULL THEN
    INSERT INTO public.messages
      (conversation_id, sender_type, sender_id, content_type, call_outcome,
       call_duration_seconds, message_id, status, created_at)
    VALUES (s.conversation_id,
      CASE WHEN s.direction = 'BUSINESS_INITIATED' THEN 'agent' ELSE 'customer' END,
      CASE WHEN s.direction = 'BUSINESS_INITIATED' THEN s.answered_by END,
      'call', v_outcome, p_duration, p_call, 'delivered', p_at)
    ON CONFLICT (message_id) WHERE content_type = 'call' DO NOTHING
    RETURNING id INTO v_message;

    IF v_message IS NOT NULL THEN
      UPDATE public.conversations SET
        last_message_text = CASE WHEN v_outcome = 'accepted' THEN
          '[call:accepted:' || p_duration::text || ']' ELSE '[call:' || v_outcome || ']' END,
        last_message_at = p_at, updated_at = now()
      WHERE id = s.conversation_id AND account_id = p_account
        AND (last_message_at IS NULL OR last_message_at <= p_at);
    END IF;
  END IF;
  RETURN s.id;
END
$$;

REVOKE ALL ON FUNCTION public.finish_whatsapp_call(uuid,text,text,uuid,uuid,integer,timestamptz,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_whatsapp_call(uuid,text,text,uuid,uuid,integer,timestamptz,text,text)
  TO service_role;

-- ############################################################
-- ##  060_supervisor_role.sql
-- ############################################################

-- Install the role in its own migration so PostgreSQL commits the enum
-- value before the permission configuration references it.
ALTER TYPE public.account_role_enum ADD VALUE IF NOT EXISTS 'supervisor' AFTER 'admin';

-- Confirma el valor nuevo del enum antes de que la 061 lo use.
COMMIT;

-- ############################################################
-- ##  061_workspace_permissions.sql
-- ############################################################

-- Tenant-local role overrides. Existing operational defaults are preserved.
CREATE OR REPLACE FUNCTION public.account_role_rank(value public.account_role_enum)
RETURNS integer
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE value
    WHEN 'owner' THEN 5
    WHEN 'admin' THEN 4
    WHEN 'supervisor' THEN 3
    WHEN 'agent' THEN 2
    WHEN 'viewer' THEN 1
    ELSE 0
  END;
$$;

CREATE OR REPLACE FUNCTION public.is_account_member(
  target_account_id uuid,
  min_role public.account_role_enum DEFAULT 'viewer'
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      -- Same order as account_role_rank, inlined: policies run this per row.
      AND CASE p.account_role WHEN 'owner' THEN 5 WHEN 'admin' THEN 4 WHEN 'supervisor' THEN 3
            WHEN 'agent' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END
        >= CASE min_role WHEN 'owner' THEN 5 WHEN 'admin' THEN 4 WHEN 'supervisor' THEN 3
            WHEN 'agent' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END
  );
$$;

CREATE TABLE IF NOT EXISTS public.workspace_permission_rules (
  permission text PRIMARY KEY,
  default_min_role public.account_role_enum NOT NULL,
  grant_min_role public.account_role_enum NOT NULL
);

INSERT INTO public.workspace_permission_rules (permission, default_min_role, grant_min_role)
VALUES
  ('conversations.read', 'viewer', 'viewer'),
  ('conversations.write', 'agent', 'agent'),
  ('contacts.read', 'viewer', 'viewer'),
  ('contacts.write', 'agent', 'agent'),
  ('contacts.export', 'owner', 'supervisor'),
  ('pipeline.read', 'viewer', 'viewer'),
  ('pipeline.write', 'agent', 'agent'),
  ('reports.read', 'viewer', 'viewer'),
  ('members.read', 'viewer', 'viewer'),
  ('members.manage', 'owner', 'supervisor'),
  ('calls.control', 'agent', 'agent'),
  ('calls.read_own', 'agent', 'agent'),
  ('calls.read_team', 'supervisor', 'agent'),
  ('transcripts.read_own', 'agent', 'agent'),
  ('transcripts.read_team', 'supervisor', 'agent'),
  ('transcripts.export', 'supervisor', 'agent'),
  ('transcripts.delete', 'admin', 'admin'),
  ('transcripts.configure', 'admin', 'admin'),
  ('learning.propose', 'agent', 'agent'),
  ('learning.approve', 'admin', 'admin'),
  ('memory.write', 'agent', 'agent')
ON CONFLICT (permission) DO UPDATE SET
  default_min_role = EXCLUDED.default_min_role,
  grant_min_role = EXCLUDED.grant_min_role;

CREATE TABLE IF NOT EXISTS public.workspace_role_permissions (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  role public.account_role_enum NOT NULL CHECK (role <> 'owner'),
  permission text NOT NULL REFERENCES public.workspace_permission_rules(permission),
  allowed boolean NOT NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, role, permission)
);

ALTER TABLE public.workspace_permission_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_role_permissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.workspace_permission_rules, public.workspace_role_permissions
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_permission_rules, public.workspace_role_permissions
  TO service_role;

CREATE OR REPLACE FUNCTION public.account_user_has_permission(
  target_account_id uuid, target_user_id uuid, target_permission text
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce((
    SELECT public.account_role_rank(p.account_role) >= public.account_role_rank(rule.grant_min_role)
      AND coalesce(o.allowed, public.account_role_rank(p.account_role) >= public.account_role_rank(rule.default_min_role))
    FROM public.profiles p
    JOIN public.workspace_permission_rules rule ON rule.permission = target_permission
    LEFT JOIN public.workspace_role_permissions o
      ON o.account_id = p.account_id AND o.role = p.account_role AND o.permission = rule.permission
    WHERE p.user_id = target_user_id AND p.account_id = target_account_id
  ), false);
$$;

CREATE OR REPLACE FUNCTION public.has_account_permission(
  target_account_id uuid, target_permission text
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.account_user_has_permission(target_account_id, auth.uid(), target_permission);
$$;

-- The caller’s account, if the permission is live. Inside a scalar subquery the
-- planner resolves it once per query. Calling has_account_permission for every
-- row made a 1,000-chat inbox twenty times slower.
CREATE OR REPLACE FUNCTION public.permitted_account(target_permission text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.account_id FROM public.profiles p
  WHERE p.user_id = auth.uid()
    AND public.account_user_has_permission(p.account_id, p.user_id, target_permission);
$$;
REVOKE ALL ON FUNCTION public.permitted_account(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.permitted_account(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_workspace_permissions(target_account_id uuid)
RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT rule.permission
  FROM public.workspace_permission_rules rule
  WHERE public.has_account_permission(target_account_id, rule.permission);
$$;

CREATE OR REPLACE FUNCTION public.get_workspace_permission_settings(target_account_id uuid)
RETURNS TABLE (
  permission text, role public.account_role_enum, default_allowed boolean,
  override_allowed boolean, configurable boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT rule.permission, roles.role,
    public.account_role_rank(roles.role) >= public.account_role_rank(rule.default_min_role),
    overrides.allowed,
    public.account_role_rank(roles.role) >= public.account_role_rank(rule.grant_min_role)
  FROM public.workspace_permission_rules rule
  CROSS JOIN unnest(enum_range(NULL::public.account_role_enum)) roles(role)
  LEFT JOIN public.workspace_role_permissions overrides
    ON overrides.account_id = target_account_id
    AND overrides.role = roles.role AND overrides.permission = rule.permission
  WHERE roles.role <> 'owner' AND public.is_account_member(target_account_id, 'admin');
$$;

CREATE OR REPLACE FUNCTION public.set_workspace_role_permission(
  target_account_id uuid, target_role public.account_role_enum, target_permission text, target_allowed boolean
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_account_member(target_account_id, 'admin') THEN
    RAISE EXCEPTION 'Permission settings require an administrator' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.workspace_permission_rules rule
    WHERE rule.permission = target_permission
      AND target_role <> 'owner'
      AND public.account_role_rank(target_role) >= public.account_role_rank(rule.grant_min_role)
  ) THEN
    RAISE EXCEPTION 'Invalid permission for the selected role' USING ERRCODE = '22023';
  END IF;
  IF target_allowed IS NULL THEN
    DELETE FROM public.workspace_role_permissions
    WHERE account_id = target_account_id AND role = target_role AND permission = target_permission;
  ELSE
    INSERT INTO public.workspace_role_permissions (account_id, role, permission, allowed, updated_by)
      VALUES (target_account_id, target_role, target_permission, target_allowed, auth.uid())
      ON CONFLICT (account_id, role, permission) DO UPDATE
      SET allowed = EXCLUDED.allowed, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.account_user_has_permission(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.account_user_has_permission(uuid, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.has_account_permission(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_account_permission(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.get_workspace_permissions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_workspace_permissions(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_workspace_permission_settings(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_workspace_permission_settings(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.set_workspace_role_permission(uuid, public.account_role_enum, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_workspace_role_permission(uuid, public.account_role_enum, text, boolean)
  TO authenticated;

-- Restrictive policies intersect the existing role, owner and tenant
-- restrictions. This also covers raw PostgREST and Realtime row visibility.
DO $$
DECLARE
  rule record;
BEGIN
  FOR rule IN SELECT * FROM (VALUES
    ('conversations', 'conversations', 'account_id', true),
    ('messages', 'conversations', '(SELECT account_id FROM public.conversations WHERE id = messages.conversation_id)', true),
    ('message_reactions', 'conversations',
      '(SELECT c.account_id FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id WHERE m.id = message_reactions.message_id)', true),
    ('ai_conversation_summaries', 'conversations',
      '(SELECT account_id FROM public.conversations WHERE id = ai_conversation_summaries.conversation_id)', false),
    ('contacts', 'contacts', 'account_id', true),
    ('contact_notes', 'contacts', 'account_id', true),
    ('contact_tasks', 'contacts', 'account_id', true),
    ('contact_custom_values', 'contacts', '(SELECT account_id FROM public.contacts WHERE id = contact_custom_values.contact_id)', true),
    ('contact_tags', 'contacts', '(SELECT account_id FROM public.contacts WHERE id = contact_tags.contact_id)', true),
    ('pipelines', 'pipeline', 'account_id', true),
    ('pipeline_stages', 'pipeline', '(SELECT account_id FROM public.pipelines WHERE id = pipeline_stages.pipeline_id)', true),
    ('deals', 'pipeline', 'account_id', true),
    ('flow_runs', 'conversations', 'account_id', false),
    ('flow_run_events', 'conversations', '(SELECT account_id FROM public.flow_runs WHERE id = flow_run_events.flow_run_id)', false),
    ('ad_campaigns', 'reports', 'account_id', false),
    ('ad_entities', 'reports', 'account_id', false),
    ('ad_metrics_daily', 'reports', 'account_id', false)
  ) AS rule_entries(tablename, permission_namespace, account_expression, manage_writes)
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS workspace_read ON public.%I', rule.tablename);
    EXECUTE format(
      'CREATE POLICY workspace_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((%s) = (SELECT public.permitted_account(%L)))',
      rule.tablename, rule.account_expression, rule.permission_namespace || '.read'
    );
    IF rule.manage_writes THEN
      EXECUTE format('DROP POLICY IF EXISTS workspace_insert ON public.%I', rule.tablename);
      EXECUTE format('DROP POLICY IF EXISTS workspace_update ON public.%I', rule.tablename);
      EXECUTE format('DROP POLICY IF EXISTS workspace_delete ON public.%I', rule.tablename);
      EXECUTE format(
        'CREATE POLICY workspace_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.has_account_permission(%s, %L) AND public.has_account_permission(%s, %L))',
        rule.tablename, rule.account_expression, rule.permission_namespace || '.read',
        rule.account_expression, rule.permission_namespace || '.write'
      );
      EXECUTE format(
        'CREATE POLICY workspace_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (public.has_account_permission(%s, %L)) WITH CHECK (public.has_account_permission(%s, %L))',
        rule.tablename, rule.account_expression, rule.permission_namespace || '.write',
        rule.account_expression, rule.permission_namespace || '.write'
      );
      EXECUTE format(
        'CREATE POLICY workspace_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (public.has_account_permission(%s, %L))',
        rule.tablename, rule.account_expression, rule.permission_namespace || '.write'
      );
    END IF;
  END LOOP;
END;
$$;

-- The existing tenant policy already ties each message to the account through
-- its conversation. Repeating that lookup for every row is only cost.
ALTER POLICY workspace_read ON public.messages
  USING ((SELECT public.permitted_account('conversations.read')) IS NOT NULL);

-- Automations run with the service role. Clients write them through the API,
-- which records the real author and checks the permission behind each step.
REVOKE INSERT, UPDATE, DELETE ON public.automations, public.automation_steps FROM anon, authenticated;

-- The inbox acknowledgement RPC runs as its owner and therefore also
-- needs an explicit check against the same action permissions.
CREATE OR REPLACE FUNCTION public.acknowledge_inbox_messages(p_conversation_id uuid, p_message_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.conversations;
BEGIN
  SELECT * INTO c FROM public.conversations WHERE id = p_conversation_id FOR NO KEY UPDATE;
  IF NOT FOUND OR NOT public.has_account_permission(c.account_id, 'conversations.read')
    OR NOT public.has_account_permission(c.account_id, 'conversations.write') THEN
    RAISE EXCEPTION 'Conversation not available for acknowledgement' USING ERRCODE = '42501';
  END IF;
  IF p_message_ids IS NULL OR cardinality(p_message_ids) > 500 OR array_position(p_message_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Expected at most 500 message IDs' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.messages WHERE id = ANY(p_message_ids) AND conversation_id <> p_conversation_id) THEN
    RAISE EXCEPTION 'Message does not belong to conversation' USING ERRCODE = '22023';
  END IF;
  UPDATE public.messages SET inbox_unread = false
    WHERE conversation_id = p_conversation_id AND id = ANY(p_message_ids) AND inbox_unread;
  SELECT * INTO c FROM public.conversations WHERE id = p_conversation_id;
  -- Missing/deleted IDs are terminal too. Retrying an already committed batch
  -- returns the same acknowledgement without touching any row.
  RETURN jsonb_build_object('acknowledged_ids', p_message_ids,
    'conversation_id', c.id, 'unread_count', c.unread_count, 'unread_revision', c.unread_revision);
END $$;
REVOKE ALL ON FUNCTION public.acknowledge_inbox_messages(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acknowledge_inbox_messages(uuid, uuid[]) TO authenticated;


-- Delegation can manage agents and viewers. An account administrator can
-- also manage supervisors when delegated. Owners retain the role ceiling.
CREATE OR REPLACE FUNCTION public.can_manage_account_role(
  target_account_id uuid, target_role public.account_role_enum
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.has_account_permission(target_account_id, 'members.manage')
    AND public.has_account_permission(target_account_id, 'members.read')
    AND target_role <> 'owner'
    AND EXISTS (
      SELECT 1 FROM public.profiles actor
      WHERE actor.user_id = auth.uid()
        AND actor.account_id = target_account_id
        AND public.account_role_rank(actor.account_role) > public.account_role_rank(target_role)
    );
$$;
REVOKE ALL ON FUNCTION public.can_manage_account_role(uuid, public.account_role_enum)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_manage_account_role(uuid, public.account_role_enum)
  TO authenticated;

DROP POLICY IF EXISTS account_invitations_select ON public.account_invitations;
DROP POLICY IF EXISTS account_invitations_modify ON public.account_invitations;
DROP POLICY IF EXISTS account_invitations_insert ON public.account_invitations;
DROP POLICY IF EXISTS account_invitations_delete ON public.account_invitations;
CREATE POLICY account_invitations_select ON public.account_invitations FOR SELECT TO authenticated
  USING (public.can_manage_account_role(account_id, role));
CREATE POLICY account_invitations_insert ON public.account_invitations FOR INSERT TO authenticated
  WITH CHECK (
    public.can_manage_account_role(account_id, role)
    AND created_by_user_id = auth.uid() AND accepted_at IS NULL AND accepted_by_user_id IS NULL
  );
CREATE POLICY account_invitations_delete ON public.account_invitations FOR DELETE TO authenticated
  USING (public.can_manage_account_role(account_id, role) AND accepted_at IS NULL);

-- A pending link stops working when its author can no longer invite that role.
CREATE OR REPLACE FUNCTION public.invitation_author_can_invite(
  p_account uuid, p_author uuid, p_role public.account_role_enum
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.account_user_has_permission(p_account, p_author, 'members.manage')
    AND EXISTS (
      SELECT 1 FROM public.profiles p WHERE p.user_id = p_author AND p.account_id = p_account
        AND public.account_role_rank(p.account_role) > public.account_role_rank(p_role)
    );
$$;
REVOKE ALL ON FUNCTION public.invitation_author_can_invite(uuid, uuid, public.account_role_enum)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.check_invitation_author() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.invitation_author_can_invite(NEW.account_id, NEW.created_by_user_id, NEW.role) THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_invitation_author() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS check_invitation_author ON public.account_invitations;
CREATE TRIGGER check_invitation_author BEFORE UPDATE OF accepted_at ON public.account_invitations
  FOR EACH ROW WHEN (OLD.accepted_at IS NULL AND NEW.accepted_at IS NOT NULL)
  EXECUTE FUNCTION public.check_invitation_author();

-- The join page and the sign-up that follows it must agree with the redemption,
-- or the guest would end up with a login and no team.
CREATE OR REPLACE FUNCTION public.peek_invitation(p_token_hash text) RETURNS json
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  inv public.account_invitations;
BEGIN
  SELECT * INTO inv FROM public.account_invitations WHERE token_hash = p_token_hash;
  IF NOT FOUND THEN RETURN json_build_object('ok', false, 'reason', 'not_found'); END IF;
  IF inv.accepted_at IS NOT NULL THEN RETURN json_build_object('ok', false, 'reason', 'used'); END IF;
  IF inv.expires_at <= now() THEN RETURN json_build_object('ok', false, 'reason', 'expired'); END IF;
  IF NOT public.invitation_author_can_invite(inv.account_id, inv.created_by_user_id, inv.role) THEN
    RETURN json_build_object('ok', false, 'reason', 'not_found');
  END IF;
  RETURN json_build_object('ok', true, 'role', inv.role, 'expires_at', inv.expires_at,
    'account_name', (SELECT name FROM public.accounts WHERE id = inv.account_id));
END;
$$;

CREATE OR REPLACE FUNCTION public.set_member_role(
  p_user_id UUID,
  p_new_role account_role_enum
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id
  INTO v_caller_account_id
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_account_permission(v_caller_account_id, 'members.manage') THEN
    RAISE EXCEPTION 'Member management is disabled for this role' USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot change your own role'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_user_id FOR UPDATE;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.can_manage_account_role(v_caller_account_id, v_target_role)
    OR p_new_role IS NULL
    OR NOT public.can_manage_account_role(v_caller_account_id, p_new_role)
  THEN
    RAISE EXCEPTION 'Target role is outside your authority' USING ERRCODE = '42501';
  END IF;

  UPDATE profiles
  SET account_role = p_new_role
  WHERE user_id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_account_member(
  p_user_id UUID
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_name TEXT;
  v_target_email TEXT;
  v_new_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id
  INTO v_caller_account_id
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_account_permission(v_caller_account_id, 'members.manage') THEN
    RAISE EXCEPTION 'Member management is disabled for this role' USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot remove yourself; transfer ownership or leave the account instead'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role, full_name, email
  INTO v_target_account_id, v_target_role, v_target_name, v_target_email
  FROM profiles
  WHERE user_id = p_user_id FOR UPDATE;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.can_manage_account_role(v_caller_account_id, v_target_role) THEN
    RAISE EXCEPTION 'Target role is outside your authority' USING ERRCODE = '42501';
  END IF;

  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_target_name, ''), v_target_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner'
  WHERE user_id = p_user_id;

  RETURN v_new_account_id;
END;
$$;

-- Only owners can access the raw integration row. Operational routes
-- resolve credentials on the server after authorizing their action.
DROP POLICY IF EXISTS whatsapp_config_select ON public.whatsapp_config;
CREATE POLICY whatsapp_config_select ON public.whatsapp_config FOR SELECT TO authenticated
  USING (public.is_account_member(account_id, 'owner'));

CREATE OR REPLACE FUNCTION public.get_whatsapp_connection_status(target_account_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.status::text FROM public.whatsapp_config c
  WHERE c.account_id = target_account_id AND public.is_account_member(c.account_id);
$$;
REVOKE ALL ON FUNCTION public.get_whatsapp_connection_status(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_whatsapp_connection_status(uuid) TO authenticated;

-- Ads reports can see safe metadata. Authenticated clients never need
-- to retrieve a copy of the encrypted integration token.
REVOKE SELECT ON public.ad_accounts FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, account_id, platform, external_id, name, currency, token_expires_at,
  status, last_error, last_synced_at, created_by, created_at, updated_at, timezone
) ON public.ad_accounts TO authenticated;

-- The signed-in member always needs their own profile to resolve the
-- account. Team roster visibility follows its separate permission.
DROP POLICY IF EXISTS workspace_member_read ON public.profiles;
CREATE POLICY workspace_member_read ON public.profiles AS RESTRICTIVE FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.has_account_permission(account_id, 'members.read'));

-- A notification can outlive the access that allowed it to be created.
-- Its original recipient must still belong to the account and retain
-- access to the underlying resource before reading it over API/Realtime.
DROP POLICY IF EXISTS workspace_notification_read ON public.notifications;
CREATE POLICY workspace_notification_read ON public.notifications AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    public.is_account_member(account_id)
    AND CASE
      WHEN type IN ('conversation_assigned', 'ai_handoff', 'incoming_message') THEN
        public.has_account_permission(account_id, 'conversations.read')
      WHEN type = 'deal_assigned' THEN public.has_account_permission(account_id, 'pipeline.read')
      WHEN type = 'missed_call' THEN public.has_account_permission(account_id, 'calls.control')
      WHEN type = 'task_due' THEN public.has_account_permission(account_id, 'contacts.read')
      ELSE true
    END
  );

NOTIFY pgrst, 'reload schema';

-- ############################################################
-- ##  062_ai_conversation_continuity.sql
-- ############################################################

-- Preserve existing configured caps and protect all legacy pauses.
ALTER TABLE public.ai_configs
  ALTER COLUMN auto_reply_max_per_conversation SET DEFAULT 50,
  ADD COLUMN IF NOT EXISTS auto_reply_unlimited boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS auto_reply_reset_hours integer NOT NULL DEFAULT 24 CHECK (auto_reply_reset_hours BETWEEN 1 AND 720),
  ADD COLUMN IF NOT EXISTS auto_reply_resume_idle boolean NOT NULL DEFAULT true;

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS ai_pause_reason text CHECK (ai_pause_reason IN (
    'commercial_closed', 'inactive', 'reply_limit', 'technical', 'manual',
    'medical', 'complaint', 'human_requested', 'needs_human', 'legacy'
  )),
  ADD COLUMN IF NOT EXISTS ai_paused_at timestamptz,
  ADD COLUMN IF NOT EXISTS ai_paused_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS ai_last_inbound_at timestamptz,
  ADD COLUMN IF NOT EXISTS ai_dispatch_id uuid;

UPDATE public.conversations
SET ai_pause_reason = 'legacy'
WHERE ai_autoreply_disabled AND ai_pause_reason IS NULL;

CREATE TABLE IF NOT EXISTS public.ai_conversation_state_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  previous_reason text,
  next_reason text,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_conversation_state_events_lookup
  ON public.ai_conversation_state_events(account_id, conversation_id, created_at DESC);
GRANT SELECT ON public.ai_conversation_state_events TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_conversation_state_events TO service_role;
ALTER TABLE public.ai_conversation_state_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY ai_conversation_state_events_select ON public.ai_conversation_state_events
  FOR SELECT TO authenticated USING (
    public.has_account_permission(account_id, 'conversations.read') AND
    EXISTS (SELECT 1 FROM public.conversations c
            WHERE c.id = conversation_id AND c.account_id = ai_conversation_state_events.account_id)
  );

CREATE OR REPLACE FUNCTION public.audit_ai_conversation_state() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.ai_pause_reason IS NULL AND NOT OLD.ai_autoreply_disabled
     AND NEW.status = 'closed' AND OLD.status <> 'closed'
     AND NEW.assigned_agent_id IS NULL AND NOT NEW.ai_autoreply_disabled THEN
    NEW.ai_pause_reason := 'commercial_closed';
    NEW.ai_autoreply_disabled := true;
  END IF;
  IF NEW.ai_autoreply_disabled AND NEW.ai_pause_reason IS NULL THEN
    NEW.ai_pause_reason := 'manual';
  ELSIF NOT NEW.ai_autoreply_disabled THEN
    NEW.ai_pause_reason := NULL;
  END IF;

  IF NEW.ai_pause_reason IS DISTINCT FROM OLD.ai_pause_reason
     OR NEW.ai_autoreply_disabled IS DISTINCT FROM OLD.ai_autoreply_disabled THEN
    NEW.ai_paused_at := CASE WHEN NEW.ai_autoreply_disabled THEN now() END;
    NEW.ai_paused_by := CASE WHEN NEW.ai_autoreply_disabled THEN auth.uid() END;
    INSERT INTO public.ai_conversation_state_events
      (account_id, conversation_id, previous_reason, next_reason, actor_user_id)
    VALUES (NEW.account_id, NEW.id, OLD.ai_pause_reason, NEW.ai_pause_reason, auth.uid());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS audit_ai_conversation_state ON public.conversations;
CREATE TRIGGER audit_ai_conversation_state
  BEFORE UPDATE OF ai_autoreply_disabled, ai_pause_reason, status ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.audit_ai_conversation_state();
REVOKE EXECUTE ON FUNCTION public.audit_ai_conversation_state() FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.ai_reply_dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  source_kind text NOT NULL CHECK (source_kind IN ('message', 'missed_call')),
  source_id text NOT NULL CHECK (char_length(source_id) BETWEEN 1 AND 512),
  activity_at timestamptz NOT NULL,
  send_reserved boolean NOT NULL DEFAULT false,
  UNIQUE(account_id, conversation_id, source_kind, source_id)
);
REVOKE ALL ON public.ai_reply_dispatches FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_reply_dispatches TO service_role;
ALTER TABLE public.ai_reply_dispatches ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.begin_ai_reply(
  p_account uuid, p_conversation uuid, p_contact uuid, p_kind text,
  p_source text, p_activity timestamptz
) RETURNS TABLE(dispatch_id uuid, decision text, reply_count integer)
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  cfg public.ai_configs%ROWTYPE;
  job_id uuid;
  renew boolean;
  activity timestamptz := least(p_activity, now());
BEGIN
  SELECT * INTO c FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account AND contact_id = p_contact FOR UPDATE;
  IF NOT FOUND OR c.assigned_agent_id IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account)
     OR (c.ai_last_inbound_at IS NOT NULL AND c.ai_last_inbound_at > activity) THEN RETURN; END IF;
  SELECT * INTO cfg FROM public.ai_configs
    WHERE account_id = p_account AND is_active AND auto_reply_enabled;
  IF NOT FOUND OR activity IS NULL OR activity < now() - interval '24 hours' THEN RETURN; END IF;
  renew := c.ai_last_inbound_at IS NOT NULL
    AND c.ai_last_inbound_at <= activity - make_interval(hours => cfg.auto_reply_reset_hours);

  -- A pause without a recorded reason is protected too.
  IF c.ai_autoreply_disabled AND (
    c.ai_pause_reason = 'commercial_closed'
    OR (c.ai_pause_reason = 'inactive' AND (p_kind = 'missed_call' OR cfg.auto_reply_resume_idle))
    OR (c.ai_pause_reason = 'reply_limit' AND (renew OR cfg.auto_reply_unlimited))
    OR (c.ai_pause_reason = 'technical' AND renew AND cfg.auto_reply_resume_idle)
  ) IS NOT TRUE THEN
    -- Trickle traffic during a quota pause restarts the inactivity timer.
    IF c.ai_pause_reason = 'reply_limit' THEN
      UPDATE public.conversations SET ai_last_inbound_at = activity WHERE id = c.id;
    END IF;
    RETURN;
  END IF;

  INSERT INTO public.ai_reply_dispatches(account_id, conversation_id, source_kind, source_id, activity_at)
    VALUES (p_account, p_conversation, p_kind, p_source, activity)
    ON CONFLICT (account_id, conversation_id, source_kind, source_id) DO NOTHING
    RETURNING id INTO job_id;
  IF job_id IS NULL THEN RETURN; END IF;
  IF renew THEN c.ai_reply_count := 0; END IF;

  UPDATE public.conversations SET
    ai_dispatch_id = job_id,
    ai_last_inbound_at = activity,
    ai_reply_count = c.ai_reply_count,
    ai_autoreply_disabled = false,
    ai_pause_reason = NULL,
    ai_handoff_summary = CASE WHEN c.ai_autoreply_disabled THEN NULL ELSE c.ai_handoff_summary END,
    status = CASE WHEN c.status = 'closed' THEN 'open' ELSE c.status END
    WHERE id = c.id;

  RETURN QUERY SELECT job_id,
    CASE WHEN NOT cfg.auto_reply_unlimited AND c.ai_reply_count >= cfg.auto_reply_max_per_conversation
      THEN 'limit' ELSE 'reply' END,
    c.ai_reply_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_ai_reply(
  p_account uuid, p_conversation uuid, p_dispatch uuid, p_transfer boolean
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  cfg public.ai_configs%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account FOR UPDATE;
  IF NOT FOUND OR c.ai_dispatch_id IS DISTINCT FROM p_dispatch
     OR c.ai_autoreply_disabled OR c.assigned_agent_id IS NOT NULL THEN RETURN false; END IF;
  SELECT * INTO cfg FROM public.ai_configs WHERE account_id = p_account AND is_active AND auto_reply_enabled;
  IF NOT FOUND OR (NOT p_transfer AND NOT cfg.auto_reply_unlimited
       AND c.ai_reply_count >= cfg.auto_reply_max_per_conversation) THEN RETURN false; END IF;
  UPDATE public.ai_reply_dispatches SET send_reserved = true
    WHERE id = p_dispatch AND conversation_id = p_conversation AND account_id = p_account AND NOT send_reserved;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT p_transfer THEN
    UPDATE public.conversations SET ai_reply_count = least(c.ai_reply_count::bigint + 1, 2147483647)
      WHERE id = c.id;
  END IF;
  RETURN true;
END;
$$;

-- The assignment path has its own durable trigger. Unassigned handoffs
-- notify the account’s agent queue directly.
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'deal_assigned', 'task_due', 'ai_handoff'));

CREATE OR REPLACE FUNCTION public.finish_ai_handoff(
  p_account uuid, p_conversation uuid, p_dispatch uuid, p_reason text,
  p_summary text, p_target uuid
) RETURNS SETOF uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  recipients uuid[];
BEGIN
  SELECT * INTO c FROM public.conversations WHERE id = p_conversation AND account_id = p_account FOR UPDATE;
  IF NOT FOUND OR c.ai_dispatch_id IS DISTINCT FROM p_dispatch
     OR c.ai_autoreply_disabled OR c.assigned_agent_id IS NOT NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = p_target AND p.account_id = p_account
       AND p.account_role::text IN ('agent','supervisor','admin','owner')) THEN p_target := NULL; END IF;
  UPDATE public.conversations SET ai_autoreply_disabled = true, ai_pause_reason = p_reason,
    ai_handoff_summary = p_summary, assigned_agent_id = p_target, ai_dispatch_id = NULL
    WHERE id = c.id;
  IF p_target IS NOT NULL THEN
    RETURN NEXT p_target;
    RETURN;
  END IF;
  SELECT ARRAY(SELECT p.user_id FROM public.profiles p WHERE p.account_id = p_account
    AND p.account_role::text IN ('agent','supervisor','admin','owner')) INTO recipients;
  INSERT INTO public.notifications(account_id, user_id, type, conversation_id, contact_id, title, body)
    SELECT p_account, recipient, 'ai_handoff', c.id, c.contact_id,
      'Conversación pendiente de atención', 'Revisa el motivo de la transferencia en la bandeja.'
      FROM unnest(recipients) AS recipient;
  RETURN QUERY SELECT unnest(recipients);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.begin_ai_reply(uuid, uuid, uuid, text, text, timestamptz),
  public.reserve_ai_reply(uuid, uuid, uuid, boolean),
  public.finish_ai_handoff(uuid, uuid, uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_ai_reply(uuid, uuid, uuid, text, text, timestamptz),
  public.reserve_ai_reply(uuid, uuid, uuid, boolean),
  public.finish_ai_handoff(uuid, uuid, uuid, text, text, uuid) TO service_role;

-- ############################################################
-- ##  063_supervised_learning_memory.sql
-- ############################################################

ALTER TABLE public.ai_configs
  ADD COLUMN IF NOT EXISTS commercial_memory_days integer NOT NULL DEFAULT 180
  CHECK (commercial_memory_days BETWEEN 1 AND 365);

-- Composite FKs make even a service-role programming error fail closed.
CREATE UNIQUE INDEX IF NOT EXISTS contacts_id_account_unique ON public.contacts(id, account_id);
CREATE UNIQUE INDEX IF NOT EXISTS conversations_id_account_unique ON public.conversations(id, account_id);

CREATE TABLE IF NOT EXISTS public.ai_contact_memory (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('name','product','interest','preference')),
  value text CHECK (char_length(value) BETWEEN 1 AND 120),
  source text NOT NULL CHECK (source IN ('customer_message','manual')),
  source_message_id text,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (account_id, contact_id, kind),
  FOREIGN KEY (contact_id, account_id) REFERENCES public.contacts(id, account_id) ON DELETE CASCADE
);
GRANT SELECT ON public.ai_contact_memory TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_contact_memory TO service_role;
ALTER TABLE public.ai_contact_memory ENABLE ROW LEVEL SECURITY;
CREATE POLICY ai_contact_memory_read ON public.ai_contact_memory FOR SELECT TO authenticated USING (
  public.has_account_permission(account_id, 'contacts.read')
  AND value IS NOT NULL AND expires_at > now()
);

CREATE TABLE IF NOT EXISTS public.ai_learning_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('agent','gap','correction')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  content text NOT NULL CHECK (char_length(content) <= 4000),
  proposed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','rejected')),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  document_id uuid REFERENCES public.ai_knowledge_documents(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conversation_id, account_id) REFERENCES public.conversations(id, account_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ai_learning_proposals_pending
  ON public.ai_learning_proposals(account_id, state, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ai_learning_proposals_one_automated_pending
  ON public.ai_learning_proposals(account_id, conversation_id, source)
  WHERE state = 'pending' AND source <> 'agent';
GRANT SELECT ON public.ai_learning_proposals TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_learning_proposals TO service_role;
ALTER TABLE public.ai_learning_proposals ENABLE ROW LEVEL SECURITY;
CREATE POLICY ai_learning_proposals_read ON public.ai_learning_proposals FOR SELECT TO authenticated USING (
  public.has_account_permission(account_id, 'learning.approve')
  OR (proposed_by = auth.uid() AND public.has_account_permission(account_id, 'learning.propose'))
);

-- Atomically publish the reviewed text and its lexical index. No pending
-- text is put in either knowledge table, and no external embedding call is
-- needed to complete approval.
CREATE OR REPLACE FUNCTION public.review_ai_learning(
  p_account uuid, p_proposal uuid, p_user uuid, p_approve boolean,
  p_title text, p_content text
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  proposal public.ai_learning_proposals%ROWTYPE;
  document uuid;
BEGIN
  SELECT * INTO proposal FROM public.ai_learning_proposals
    WHERE account_id = p_account AND id = p_proposal AND state = 'pending' FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE account_id = p_account AND user_id = p_user
      AND account_role::text IN ('owner','admin')
  ) THEN RETURN false; END IF;
  IF p_approve THEN
    IF char_length(trim(p_title)) NOT BETWEEN 1 AND 160
       OR char_length(trim(p_content)) NOT BETWEEN 1 AND 4000 THEN RETURN false; END IF;
    INSERT INTO public.ai_knowledge_documents(account_id, created_by, title, content)
      VALUES (p_account, p_user, p_title, p_content) RETURNING id INTO document;
    INSERT INTO public.ai_knowledge_chunks(account_id, document_id, chunk_index, content)
      VALUES (p_account, document, 0, p_content);
  END IF;
  UPDATE public.ai_learning_proposals SET
    state = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
    title = CASE WHEN p_approve THEN p_title ELSE title END,
    content = CASE WHEN p_approve THEN p_content ELSE content END,
    reviewed_by = p_user, reviewed_at = now(), document_id = document
    WHERE id = proposal.id;
  RETURN true;
END;
$$;

-- Keep manual corrections and deletions sticky when the model learns a
-- value again. A conversation refreshes expiry only for live rows.
CREATE OR REPLACE FUNCTION public.remember_ai_contact(
  p_account uuid, p_contact uuid, p_message text, p_values jsonb, p_activity timestamptz
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  ttl integer;
  expiry timestamptz;
BEGIN
  SELECT commercial_memory_days INTO ttl FROM public.ai_configs WHERE account_id = p_account;
  expiry := LEAST(p_activity, now()) + make_interval(days => coalesce(ttl, 180));
  UPDATE public.ai_contact_memory SET expires_at = GREATEST(expires_at, expiry)
    WHERE account_id = p_account AND contact_id = p_contact AND value IS NOT NULL AND expires_at > now();
  INSERT INTO public.ai_contact_memory(account_id, contact_id, kind, value, source, source_message_id, expires_at)
    SELECT p_account, p_contact, item.key, item.value, 'customer_message', p_message, expiry
    FROM jsonb_each_text(p_values) AS item
    ON CONFLICT (account_id, contact_id, kind) DO UPDATE SET
      value = EXCLUDED.value, source_message_id = EXCLUDED.source_message_id,
      expires_at = EXCLUDED.expires_at, updated_at = now()
    WHERE ai_contact_memory.source = 'customer_message'
      AND ai_contact_memory.value IS NOT NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.review_ai_learning(uuid, uuid, uuid, boolean, text, text),
  public.remember_ai_contact(uuid, uuid, text, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_ai_learning(uuid, uuid, uuid, boolean, text, text),
  public.remember_ai_contact(uuid, uuid, text, jsonb, timestamptz) TO service_role;

-- ############################################################
-- ##  064_ai_privacy_controls.sql
-- ############################################################

-- Browser clients can observe activation but do not need the encrypted
-- integration credentials. Owner integration changes and administrator
-- policy changes go through the server.
REVOKE ALL ON public.ai_configs FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, account_id, is_active, auto_reply_enabled) ON public.ai_configs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_configs TO service_role;

CREATE INDEX IF NOT EXISTS ai_contact_memory_expiry ON public.ai_contact_memory(expires_at) WHERE value IS NOT NULL;

CREATE OR REPLACE FUNCTION public.refresh_ai_memory_on_interaction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.content_type = 'call' OR NEW.sender_type NOT IN ('customer', 'agent') THEN RETURN NEW; END IF;
  UPDATE public.ai_contact_memory memory
    SET expires_at = GREATEST(memory.expires_at, NEW.created_at + make_interval(days => cfg.commercial_memory_days))
    FROM public.conversations c JOIN public.ai_configs cfg ON cfg.account_id = c.account_id
    WHERE c.id = NEW.conversation_id AND memory.account_id = c.account_id AND memory.contact_id = c.contact_id
      AND memory.value IS NOT NULL AND memory.expires_at > now();
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.refresh_ai_memory_on_interaction() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS refresh_ai_memory_on_interaction ON public.messages;
CREATE TRIGGER refresh_ai_memory_on_interaction AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.refresh_ai_memory_on_interaction();

CREATE OR REPLACE FUNCTION public.prune_expired_ai_memory() RETURNS void
LANGUAGE sql SET search_path = '' AS $$
  DELETE FROM public.ai_contact_memory
  WHERE (account_id, contact_id, kind) IN (
    SELECT account_id, contact_id, kind FROM public.ai_contact_memory
      WHERE value IS NOT NULL AND expires_at <= now() ORDER BY expires_at LIMIT 500
      FOR UPDATE SKIP LOCKED
  )
$$;
REVOKE EXECUTE ON FUNCTION public.prune_expired_ai_memory() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_expired_ai_memory() TO service_role;

-- ############################################################
-- ##  065_call_distribution.sql
-- ############################################################

ALTER TABLE public.call_sessions DROP CONSTRAINT call_sessions_direction_check;
ALTER TABLE public.call_sessions ADD CHECK (direction IN ('USER_INITIATED', 'BUSINESS_INITIATED'));
ALTER TABLE public.call_sessions ADD COLUMN priority_until timestamptz,
  ADD COLUMN assigned_at_ring uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN escalated_at timestamptz,
  ADD COLUMN followup_started_at timestamptz,
  ADD COLUMN transcription_skipped boolean NOT NULL DEFAULT false;

CREATE TABLE public.call_workspace_settings (
  account_id uuid PRIMARY KEY REFERENCES public.accounts ON DELETE CASCADE,
  phone_number_id text NOT NULL,
  distribution_enabled boolean NOT NULL DEFAULT false,
  outbound_enabled boolean NOT NULL DEFAULT false,
  priority_seconds smallint NOT NULL DEFAULT 15 CHECK (priority_seconds BETWEEN 0 AND 25),
  callback_minutes smallint NOT NULL DEFAULT 30 CHECK (callback_minutes BETWEEN 5 AND 480),
  timezone text NOT NULL DEFAULT 'UTC',
  weekdays smallint[] NOT NULL DEFAULT '{1,2,3,4,5}',
  work_start time NOT NULL DEFAULT '09:00',
  work_end time NOT NULL DEFAULT '18:00',
  CHECK (work_end > work_start AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[] AND cardinality(weekdays) > 0)
);
ALTER TABLE public.call_workspace_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.call_workspace_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.call_workspace_settings TO service_role;

CREATE TABLE public.call_agent_schedule (
  account_id uuid NOT NULL REFERENCES public.accounts ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  weekdays smallint[],
  work_start time,
  work_end time,
  pause_until timestamptz,
  available_until timestamptz,
  PRIMARY KEY (account_id, user_id),
  CHECK (weekdays IS NULL OR (cardinality(weekdays) > 0 AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[])),
  CHECK ((work_start IS NULL AND work_end IS NULL) OR (work_start IS NOT NULL AND work_end > work_start))
);
ALTER TABLE public.call_agent_schedule ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.call_agent_schedule FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.call_agent_schedule TO service_role;

CREATE FUNCTION public.call_available_agents(p_account uuid, p_at timestamptz)
RETURNS SETOF uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p.user_id FROM public.profiles p
    JOIN public.call_workspace_settings w ON w.account_id = p.account_id AND w.distribution_enabled
    LEFT JOIN public.call_agent_schedule a ON a.account_id = p.account_id AND a.user_id = p.user_id
    CROSS JOIN LATERAL (SELECT p_at AT TIME ZONE w.timezone AS local_time) z
  WHERE p.account_id = p_account AND public.account_user_has_permission(p_account, p.user_id, 'calls.control')
    AND (a.pause_until IS NULL OR a.pause_until <= p_at)
    AND (a.available_until > p_at OR (
      EXTRACT(ISODOW FROM z.local_time)::smallint = ANY(COALESCE(a.weekdays, w.weekdays))
      AND z.local_time::time >= COALESCE(a.work_start, w.work_start)
      AND z.local_time::time < COALESCE(a.work_end, w.work_end)
    ))
    AND NOT EXISTS (
      SELECT 1 FROM public.call_sessions s
      WHERE s.account_id = p_account AND s.answered_by = p.user_id
        AND ((s.status = 'claimed' AND s.expires_at > p_at) OR
             (s.status = 'connected' AND
              coalesce(s.last_seen_at, s.connected_at, s.answered_at, s.created_at) > p_at - interval '3 minutes'))
    )
$$;

CREATE FUNCTION public.escalate_whatsapp_call(p_account uuid, p_session uuid)
RETURNS uuid[] LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  s public.call_sessions;
  recipients uuid[];
BEGIN
  SELECT * INTO s FROM public.call_sessions
  WHERE id = p_session AND account_id = p_account AND status = 'ringing'
    AND priority_until <= now() AND escalated_at IS NULL AND expires_at > now()
    AND hangup_started_at IS NULL AND direction = 'USER_INITIATED' FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.call_workspace_settings
    WHERE account_id = p_account AND phone_number_id = s.phone_number_id AND distribution_enabled
  ) THEN RETURN NULL; END IF;

  SELECT COALESCE(array_agg(agent_id), '{}'::uuid[]) INTO recipients
  FROM public.call_available_agents(p_account, now()) AS agent_id
  WHERE NOT (agent_id = ANY(s.ring_user_ids));
  UPDATE public.call_sessions SET ring_user_ids = ring_user_ids || recipients, escalated_at = now()
  WHERE id = s.id;
  RETURN recipients;
END
$$;

CREATE INDEX call_sessions_escalation_due ON public.call_sessions(priority_until)
  WHERE status = 'ringing' AND priority_until IS NOT NULL AND escalated_at IS NULL;
CREATE INDEX call_sessions_pending_followup ON public.call_sessions(ended_at)
  WHERE outcome = 'missed' AND followup_started_at IS NULL;
CREATE INDEX call_sessions_participant ON public.call_sessions(account_id, answered_by);

CREATE FUNCTION public.call_working_deadline(p_account uuid, p_user uuid, p_from timestamptz, p_minutes integer)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  slot record;
  left_to_schedule interval := make_interval(mins => p_minutes);
BEGIN
  FOR slot IN
    SELECT greatest(p_from, (d.day::date + COALESCE(a.work_start, w.work_start)) AT TIME ZONE w.timezone) AS starts_at,
           (d.day::date + COALESCE(a.work_end, w.work_end)) AT TIME ZONE w.timezone AS ends_at
    FROM public.call_workspace_settings w
    LEFT JOIN public.call_agent_schedule a ON a.account_id = p_account AND a.user_id = p_user
    CROSS JOIN LATERAL generate_series(
      date_trunc('day', p_from AT TIME ZONE w.timezone),
      date_trunc('day', p_from AT TIME ZONE w.timezone) + interval '45 days',
      interval '1 day'
    ) AS d(day)
    WHERE w.account_id = p_account AND EXTRACT(ISODOW FROM d.day)::smallint = ANY(COALESCE(a.weekdays, w.weekdays))
    ORDER BY d.day
  LOOP
    IF slot.ends_at <= slot.starts_at THEN CONTINUE; END IF;
    IF left_to_schedule <= slot.ends_at - slot.starts_at THEN RETURN slot.starts_at + left_to_schedule; END IF;
    left_to_schedule := left_to_schedule - (slot.ends_at - slot.starts_at);
  END LOOP;
  RETURN p_from + make_interval(mins => p_minutes);
END
$$;

CREATE FUNCTION public.call_next_shift(p_account uuid, p_user uuid)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT min((d.day::date + COALESCE(a.work_start, w.work_start)) AT TIME ZONE w.timezone)
  FROM public.call_workspace_settings w
  LEFT JOIN public.call_agent_schedule a ON a.account_id = p_account AND a.user_id = p_user
  CROSS JOIN LATERAL generate_series(
    date_trunc('day', now() AT TIME ZONE w.timezone),
    date_trunc('day', now() AT TIME ZONE w.timezone) + interval '7 days',
    interval '1 day'
  ) AS d(day)
  WHERE w.account_id = p_account AND EXTRACT(ISODOW FROM d.day)::smallint = ANY(COALESCE(a.weekdays, w.weekdays))
    AND ((d.day::date + COALESCE(a.work_start, w.work_start)) AT TIME ZONE w.timezone) > now()
$$;

ALTER TABLE public.contact_tasks ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE public.contact_tasks DROP CONSTRAINT contact_tasks_created_by_fkey;
ALTER TABLE public.contact_tasks ADD FOREIGN KEY (created_by) REFERENCES auth.users ON DELETE SET NULL;
ALTER TABLE public.contact_tasks ADD COLUMN assigned_user_id uuid REFERENCES auth.users ON DELETE SET NULL,
  ADD COLUMN call_session_id uuid UNIQUE REFERENCES public.call_sessions ON DELETE SET NULL;
DROP POLICY contact_tasks_insert ON public.contact_tasks;
CREATE POLICY contact_tasks_insert ON public.contact_tasks FOR INSERT TO authenticated WITH CHECK (
  public.has_account_permission(account_id, 'conversations.write') AND auth.uid() = created_by
  AND call_session_id IS NULL AND assigned_user_id IS NULL
  AND EXISTS (SELECT 1 FROM public.contacts c WHERE c.id = contact_tasks.contact_id AND c.account_id = contact_tasks.account_id)
  AND (conversation_id IS NULL OR EXISTS (
    SELECT 1 FROM public.conversations c WHERE c.id = contact_tasks.conversation_id
      AND c.account_id = contact_tasks.account_id AND c.contact_id = contact_tasks.contact_id))
);
DROP POLICY contact_tasks_update ON public.contact_tasks;
CREATE POLICY contact_tasks_update ON public.contact_tasks FOR UPDATE TO authenticated USING (
  public.has_account_permission(account_id, 'conversations.write') AND
  (created_by = auth.uid() OR assigned_user_id = auth.uid() OR public.is_account_member(account_id, 'admin')
    OR (call_session_id IS NOT NULL AND assigned_user_id IS NULL))
);
REVOKE UPDATE ON public.contact_tasks FROM authenticated;
GRANT UPDATE (title, notes, due_at, completed_at, notified_at, updated_at) ON public.contact_tasks TO authenticated;

ALTER TABLE public.notifications DROP CONSTRAINT notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'deal_assigned', 'task_due', 'ai_handoff', 'missed_call'));

CREATE FUNCTION public.create_missed_call_task()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  settings public.call_workspace_settings;
  responsible uuid;
BEGIN
  IF NEW.outcome IS DISTINCT FROM 'missed' OR OLD.outcome IS NOT NULL OR NEW.contact_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO settings FROM public.call_workspace_settings
  WHERE account_id = NEW.account_id AND phone_number_id = NEW.phone_number_id AND distribution_enabled;
  IF NOT FOUND THEN RETURN NEW; END IF;

  SELECT c.assigned_agent_id INTO responsible FROM public.conversations c
  WHERE c.id = NEW.conversation_id AND c.account_id = NEW.account_id
    AND public.account_user_has_permission(NEW.account_id, c.assigned_agent_id, 'calls.control');

  INSERT INTO public.contact_tasks
    (account_id, contact_id, conversation_id, assigned_user_id, call_session_id, title, due_at)
  VALUES (NEW.account_id, NEW.contact_id, NEW.conversation_id, responsible, NEW.id,
    'Devolver llamada de WhatsApp', public.call_working_deadline(NEW.account_id, responsible, NEW.ended_at, settings.callback_minutes))
  ON CONFLICT (call_session_id) DO NOTHING;
  IF NOT FOUND THEN RETURN NEW; END IF;

  INSERT INTO public.notifications (account_id, user_id, type, conversation_id, contact_id, title, body)
  SELECT NEW.account_id, p.user_id, 'missed_call', NEW.conversation_id, NEW.contact_id,
    'Llamada de WhatsApp perdida', 'Hay una devolución de llamada pendiente para este contacto.'
  FROM public.profiles p
  WHERE p.account_id = NEW.account_id AND (responsible IS NULL OR p.user_id = responsible)
    AND public.account_user_has_permission(NEW.account_id, p.user_id, 'calls.control');
  RETURN NEW;
END
$$;

CREATE TRIGGER call_session_missed_task AFTER UPDATE OF outcome ON public.call_sessions
FOR EACH ROW EXECUTE FUNCTION public.create_missed_call_task();

DROP POLICY call_sessions_select ON public.call_sessions;
CREATE POLICY call_sessions_select ON public.call_sessions FOR SELECT TO authenticated USING (
  public.has_account_permission(account_id, 'calls.read_team') OR
  (public.has_account_permission(account_id, 'calls.read_own') AND answered_by = auth.uid()) OR
  (public.has_account_permission(account_id, 'calls.control') AND auth.uid() = ANY(ring_user_ids))
);
REVOKE SELECT ON public.call_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, account_id, conversation_id, contact_id, status, direction, ring_user_ids,
  answered_by, answered_at, ended_at, created_at, expires_at, duration_seconds, outcome)
  ON public.call_sessions TO authenticated;
CREATE INDEX call_sessions_unfinished ON public.call_sessions(created_at)
  WHERE outcome IS NULL AND status IN ('claimed', 'connected', 'failed', 'ended', 'rejected');

REVOKE EXECUTE ON FUNCTION public.call_available_agents(uuid,timestamptz),
  public.escalate_whatsapp_call(uuid,uuid), public.call_working_deadline(uuid,uuid,timestamptz,integer),
  public.call_next_shift(uuid,uuid), public.create_missed_call_task() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_available_agents(uuid,timestamptz),
  public.escalate_whatsapp_call(uuid,uuid), public.call_working_deadline(uuid,uuid,timestamptz,integer),
  public.call_next_shift(uuid,uuid) TO service_role;

-- ############################################################
-- ##  066_call_transcripts.sql
-- ############################################################

ALTER TABLE public.call_workspace_settings
  ADD COLUMN transcription_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE public.call_transcription_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.contacts ON DELETE CASCADE,
  granted boolean NOT NULL,
  evidence_source text NOT NULL CHECK (char_length(evidence_source) BETWEEN 1 AND 100),
  evidence_reference text NOT NULL CHECK (char_length(evidence_reference) BETWEEN 1 AND 250),
  purpose text NOT NULL CHECK (char_length(purpose) BETWEEN 1 AND 250),
  recorded_by uuid REFERENCES auth.users ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  valid_until timestamptz
);
CREATE INDEX call_transcription_consent_latest
  ON public.call_transcription_consents(account_id, contact_id, recorded_at DESC, id DESC);

CREATE TABLE public.call_transcripts (
  call_session_id uuid PRIMARY KEY REFERENCES public.call_sessions ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts ON DELETE CASCADE,
  consent_id uuid NOT NULL REFERENCES public.call_transcription_consents ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'processing' CHECK (state IN ('processing','available','partial','unavailable','deleted')),
  transcript_text text,
  summary_text text,
  media_id text,
  media_digest text,
  summary_state text NOT NULL DEFAULT 'idle' CHECK (summary_state IN ('idle','pending','available','failed')),
  received_at timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX call_transcripts_processing ON public.call_transcripts(next_attempt_at)
 WHERE state = 'processing' OR summary_state = 'pending';

ALTER TABLE public.call_transcription_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_transcripts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.call_transcription_consents, public.call_transcripts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.call_transcription_consents, public.call_transcripts TO service_role;

-- Deleting a contact removes its calls and their transcripts with it, so it
-- takes the permission to delete transcripts. Jobs without a user, such as
-- closing an account, are not affected.
CREATE FUNCTION public.protect_contact_transcripts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_account_permission(OLD.account_id, 'transcripts.delete')
    AND EXISTS (
      SELECT 1 FROM public.call_sessions s JOIN public.call_transcripts t ON t.call_session_id = s.id
      WHERE s.contact_id = OLD.id AND s.account_id = OLD.account_id AND t.state <> 'deleted' AND t.transcript_text IS NOT NULL
    )
  THEN RAISE EXCEPTION 'This contact has call transcripts you cannot delete' USING ERRCODE = '42501'; END IF;
  RETURN OLD;
END
$$;
REVOKE ALL ON FUNCTION public.protect_contact_transcripts() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER protect_contact_transcripts BEFORE DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.protect_contact_transcripts();

CREATE FUNCTION public.opt_in_call_transcription(p_account uuid, p_call uuid, p_contact uuid)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE consent public.call_transcription_consents;
BEGIN
  PERFORM 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.call_sessions s JOIN public.call_workspace_settings w
      ON w.account_id = s.account_id AND w.phone_number_id = s.phone_number_id
    WHERE s.id = p_call AND s.account_id = p_account AND s.contact_id = p_contact
      AND w.transcription_enabled AND NOT s.transcription_skipped AND s.status = 'claimed'
  ) THEN RETURN NULL; END IF;
  SELECT * INTO consent FROM public.call_transcription_consents
  WHERE account_id = p_account AND contact_id = p_contact
  ORDER BY recorded_at DESC, id DESC LIMIT 1;
  IF consent.granted IS NOT TRUE OR consent.valid_until <= now() THEN RETURN NULL; END IF;
  INSERT INTO public.call_transcripts(call_session_id, account_id, consent_id)
    VALUES (p_call, p_account, consent.id) ON CONFLICT DO NOTHING;
  RETURN consent.purpose;
END
$$;

CREATE FUNCTION public.record_call_transcription_consent(
  p_account uuid, p_contact uuid, p_actor uuid, p_granted boolean,
  p_source text, p_reference text, p_purpose text, p_valid_until timestamptz
) RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE new_id uuid;
BEGIN
  PERFORM 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.call_transcription_consents
    (account_id, contact_id, recorded_by, granted, evidence_source, evidence_reference, purpose, valid_until)
  VALUES (p_account, p_contact, p_actor, p_granted, p_source, p_reference, p_purpose, p_valid_until)
  RETURNING id INTO new_id;

  IF NOT p_granted THEN
    UPDATE public.call_transcripts t SET state = 'unavailable', summary_state = 'idle',
      media_id = NULL, media_digest = NULL
    FROM public.call_sessions s
    -- Also when the call just ended and Meta has not delivered the text yet.
    WHERE s.id = t.call_session_id AND s.account_id = p_account AND s.contact_id = p_contact
      AND t.state = 'processing';
  END IF;
  RETURN new_id;
END
$$;

REVOKE EXECUTE ON FUNCTION public.opt_in_call_transcription(uuid,uuid,uuid),
  public.record_call_transcription_consent(uuid,uuid,uuid,boolean,text,text,text,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.opt_in_call_transcription(uuid,uuid,uuid),
  public.record_call_transcription_consent(uuid,uuid,uuid,boolean,text,text,text,timestamptz)
  TO service_role;

-- ############################################################
-- ##  067_call_access_and_permissions.sql
-- ############################################################

CREATE TABLE public.whatsapp_call_grants (
  account_id uuid NOT NULL REFERENCES public.accounts ON DELETE CASCADE,
  phone_number_id text NOT NULL,
  recipient text NOT NULL,
  provider_message_id text NOT NULL,
  granted boolean NOT NULL,
  occurred_at timestamptz NOT NULL,
  PRIMARY KEY (account_id, phone_number_id, recipient)
);
ALTER TABLE public.whatsapp_call_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_call_grants FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_call_grants TO service_role;

CREATE FUNCTION public.record_whatsapp_call_grant(
  p_account uuid, p_line text, p_recipient text, p_message text, p_granted boolean, p_at timestamptz
) RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.whatsapp_call_grants
    (account_id, phone_number_id, recipient, provider_message_id, granted, occurred_at)
  VALUES (p_account, p_line, p_recipient, p_message, p_granted, p_at)
  ON CONFLICT (account_id, phone_number_id, recipient) DO UPDATE SET
    provider_message_id = excluded.provider_message_id, granted = excluded.granted, occurred_at = excluded.occurred_at
  WHERE excluded.occurred_at > whatsapp_call_grants.occurred_at OR
    (excluded.occurred_at = whatsapp_call_grants.occurred_at AND NOT excluded.granted)
$$;
REVOKE EXECUTE ON FUNCTION public.record_whatsapp_call_grant(uuid,text,text,text,boolean,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_whatsapp_call_grant(uuid,text,text,text,boolean,timestamptz) TO service_role;

-- Access to call entries in the thread follows the same live permissions as
-- call history, including rows sent via Postgres Changes.
CREATE FUNCTION public.can_read_call_message(p_conversation uuid, p_call text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conversations c
    LEFT JOIN public.call_sessions s ON s.account_id = c.account_id
      AND s.wa_call_id = p_call AND s.conversation_id = c.id
    WHERE c.id = p_conversation AND (
      public.has_account_permission(c.account_id, 'calls.read_team') OR
      (public.has_account_permission(c.account_id, 'calls.read_own') AND
        (s.answered_by = auth.uid() OR (s.answered_by IS NULL AND s.assigned_at_ring = auth.uid())))
    )
  )
$$;
REVOKE EXECUTE ON FUNCTION public.can_read_call_message(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_call_message(uuid,text) TO authenticated;
CREATE POLICY call_message_read ON public.messages AS RESTRICTIVE FOR SELECT TO authenticated
  USING (content_type <> 'call' OR public.can_read_call_message(conversation_id, message_id));

CREATE OR REPLACE FUNCTION public.process_due_tasks()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_account uuid;
  v_count integer := 0;
  v_task record;
BEGIN
  SELECT account_id INTO v_account FROM public.profiles WHERE user_id = v_user;
  IF v_account IS NULL THEN RETURN 0; END IF;

  FOR v_task IN SELECT t.* FROM public.contact_tasks t
    WHERE t.account_id = v_account AND t.due_at <= now()
      AND t.completed_at IS NULL AND t.notified_at IS NULL
      AND (t.created_by = v_user OR t.assigned_user_id = v_user OR
        (t.call_session_id IS NOT NULL AND t.assigned_user_id IS NULL
          AND public.has_account_permission(v_account, 'calls.control')))
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.contact_tasks SET notified_at = now(), updated_at = now() WHERE id = v_task.id;
    INSERT INTO public.notifications
      (account_id, user_id, type, conversation_id, contact_id, actor_user_id, title, body)
    SELECT v_account, p.user_id, 'task_due', v_task.conversation_id, v_task.contact_id,
      v_task.created_by, v_task.title, coalesce(v_task.notes, '')
    FROM public.profiles p WHERE p.account_id = v_account AND (
      p.user_id = coalesce(v_task.assigned_user_id, v_task.created_by) OR
      (v_task.call_session_id IS NOT NULL AND v_task.assigned_user_id IS NULL
        AND public.account_user_has_permission(v_account, p.user_id, 'calls.control'))
    );
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END
$$;

-- ############################################################
-- ##  068_web_push.sql
-- ############################################################

CREATE TABLE public.web_push_subscriptions (
  endpoint text PRIMARY KEY CHECK (length(endpoint) <= 2048),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX web_push_subscriptions_account_user
  ON public.web_push_subscriptions(account_id, user_id);

ALTER TABLE public.web_push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.web_push_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.web_push_subscriptions TO service_role;

CREATE FUNCTION public.register_web_push(
  p_account_id uuid, p_user_id uuid, p_endpoint text, p_p256dh text, p_auth text
) RETURNS boolean
LANGUAGE sql
SET search_path = ''
AS $$
  WITH saved AS (
    INSERT INTO public.web_push_subscriptions (account_id, user_id, endpoint, p256dh, auth)
    SELECT p_account_id, p_user_id, p_endpoint, p_p256dh, p_auth
    WHERE EXISTS (SELECT 1 FROM public.profiles WHERE account_id = p_account_id AND user_id = p_user_id)
    ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, updated_at = now()
    WHERE web_push_subscriptions.account_id = EXCLUDED.account_id
      AND web_push_subscriptions.user_id = EXCLUDED.user_id
    RETURNING true
  )
  SELECT EXISTS (SELECT 1 FROM saved);
$$;

REVOKE ALL ON FUNCTION public.register_web_push(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_web_push(uuid, uuid, text, text, text) TO service_role;

CREATE FUNCTION public.web_push_recipients(p_account_id uuid, p_user_ids uuid[], p_kind text)
RETURNS TABLE(endpoint text, p256dh text, auth text)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT s.endpoint, s.p256dh, s.auth FROM public.web_push_subscriptions s
  WHERE s.account_id = p_account_id
    AND (p_user_ids IS NULL OR s.user_id = ANY(p_user_ids))
    AND CASE
      WHEN p_kind = 'call' THEN public.account_user_has_permission(s.account_id, s.user_id, 'calls.control')
      WHEN p_kind IN ('message', 'transfer') THEN public.account_user_has_permission(s.account_id, s.user_id, 'conversations.read')
      ELSE false
    END;
$$;

REVOKE ALL ON FUNCTION public.web_push_recipients(uuid, uuid[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.web_push_recipients(uuid, uuid[], text) TO service_role;

-- ############################################################
-- ##  069_inbox_snooze.sql
-- ############################################################

ALTER TABLE public.conversations
  ADD COLUMN snoozed_until timestamptz,
  ADD COLUMN last_inbox_sender text CHECK (last_inbox_sender IN ('customer', 'agent', 'bot')),
  ADD COLUMN last_inbox_message_at timestamptz,
  ADD COLUMN last_inbox_message_id uuid;

CREATE INDEX conversations_next_snooze
  ON public.conversations(snoozed_until) WHERE status = 'pending' AND snoozed_until IS NOT NULL;

CREATE FUNCTION public.clear_inactive_conversation_snooze() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.status <> 'pending' THEN NEW.snoozed_until := NULL; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER clear_inactive_conversation_snooze
  BEFORE UPDATE OF status, snoozed_until ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.clear_inactive_conversation_snooze();

CREATE FUNCTION public.reopen_due_conversations() RETURNS bigint
LANGUAGE sql SET search_path = '' AS $$
  WITH reopened AS (
    UPDATE public.conversations SET status = 'open', snoozed_until = NULL, updated_at = now()
    WHERE status = 'pending' AND snoozed_until <= now()
    RETURNING id
  ) SELECT count(*) FROM reopened;
$$;

CREATE FUNCTION public.update_inbox_message_direction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.content_type = 'call' OR NEW.sender_type IS NULL THEN RETURN NEW; END IF;
  UPDATE public.conversations
    SET last_inbox_message_at = NEW.created_at, last_inbox_message_id = NEW.id, last_inbox_sender = NEW.sender_type
  WHERE id = NEW.conversation_id AND (last_inbox_message_at IS NULL
    OR (last_inbox_message_at, last_inbox_message_id) < (NEW.created_at, NEW.id));
  RETURN NEW;
END;
$$;

CREATE TRIGGER update_inbox_message_direction
  AFTER INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION public.update_inbox_message_direction();

WITH recent AS (
  SELECT DISTINCT ON (conversation_id) id, conversation_id, created_at, sender_type
  FROM public.messages WHERE content_type <> 'call'
  ORDER BY conversation_id, created_at DESC, id DESC
)
UPDATE public.conversations c
SET last_inbox_message_at = recent.created_at, last_inbox_message_id = recent.id, last_inbox_sender = recent.sender_type
FROM recent WHERE c.id = recent.conversation_id AND (c.last_inbox_message_at IS NULL
  OR (c.last_inbox_message_at, c.last_inbox_message_id) < (recent.created_at, recent.id));

REVOKE ALL ON FUNCTION public.reopen_due_conversations() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reopen_due_conversations() TO service_role;
REVOKE ALL ON FUNCTION public.update_inbox_message_direction() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clear_inactive_conversation_snooze() FROM PUBLIC, anon, authenticated;

-- ############################################################
-- ##  070_tenant_isolation.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 070_tenant_isolation
--
-- Pertenecer a una empresa lo decide la base, no el navegador:
--
--   1. El perfil lo crea `handle_new_user` al dar de alta el usuario.
--      Desde el navegador no se inserta.
--   2. Canjear una invitación no borra una empresa con más miembros.
--   3. El listado de los buckets lo lee quien pertenece a la carpeta. Los
--      buckets siguen siendo públicos por URL: Meta descarga de ahí los
--      adjuntos, y eso no pasa por estas políticas.
--   4. `webhook_token` tiene valor por defecto, así que una empresa nueva
--      puede guardar su primera conexión de WhatsApp.
--
-- No necesita cambios en la aplicación: funciona con la desplegada hoy y
-- con la instalación anterior. Idempotente. Ejecutar en una transacción.
-- ============================================================

-- Casi todas las políticas leen `profiles`: mejor no esperar y repetir.
SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Perfiles
-- ------------------------------------------------------------

DROP POLICY IF EXISTS profiles_insert ON public.profiles;

-- Las funciones de alta, invitación y miembros corren como `postgres` y el
-- servidor como `service_role`; el navegador, como `authenticated`.
CREATE OR REPLACE FUNCTION public.enforce_profile_privilege_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'profiles are created at signup; they cannot be inserted directly'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.account_role IS DISTINCT FROM OLD.account_role
     OR NEW.account_id IS DISTINCT FROM OLD.account_id
  THEN
    RAISE EXCEPTION
      'account_role and account_id cannot be changed directly; use the account member/invitation RPCs'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_profile_privilege_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_profile_privilege_columns ON public.profiles;
CREATE TRIGGER enforce_profile_privilege_columns
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_privilege_columns();

-- ------------------------------------------------------------
-- 2. Invitaciones: el cuerpo de la 019 más la comprobación de compañeros.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID  -- the joined account_id
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  -- Caller’s current account + its owner.
  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id;

  IF v_old_account_id IS NULL THEN
    -- Defensive — every authenticated user has a profile post-017.
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  -- Edge case: the inviter sent themselves a link, or the
  -- caller is somehow already in the inviter’s account.
  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  -- Safety: the caller must be the SOLE OWNER of their current
  -- account (i.e. their fresh personal account from signup or a
  -- prior removal). Any other state means they’re either:
  --   - a member of another shared account (joining a second
  --     would silently orphan their access to the first), or
  --   - the owner of an account with teammates (they’d abandon
  --     their team to join the inviter’s).
  -- Either way, the safe answer is "make a different login".
  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Deleting the old account below also deletes the profiles in it, so it
  -- must have no other members. The row lock makes a teammate who is joining
  -- at this moment wait, so the check cannot miss them.
  PERFORM 1 FROM accounts WHERE id = v_old_account_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id AND user_id <> v_caller_id
  ) THEN
    RAISE EXCEPTION 'Your account has other members; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Belt: even if they own their account, refuse if it has any
  -- domain data — joining would orphan their contacts, deals,
  -- broadcasts, automations, flows, templates, etc.
  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Move the profile first so the cascade-on-delete of the old
  -- account doesn’t try to nuke this user’s profile too.
  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  -- Clean up the orphan personal account. Empty by the checks
  -- above, so this is purely housekeeping — no cascades fire
  -- because no other rows reference it.
  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;

-- ------------------------------------------------------------
-- 3. Listado de archivos por carpeta
--
-- Reemplazar y borrar un archivo exige poder leer su fila; por eso cada
-- bucket conserva una política de lectura.
-- ------------------------------------------------------------

DROP POLICY IF EXISTS "Avatars are publicly readable" ON storage.objects;
DROP POLICY IF EXISTS "Flow media is publicly readable" ON storage.objects;
DROP POLICY IF EXISTS "Chat media is publicly readable" ON storage.objects;

DROP POLICY IF EXISTS "Users can read their own avatar" ON storage.objects;
CREATE POLICY "Users can read their own avatar"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "Members can read flow media" ON storage.objects;
CREATE POLICY "Members can read flow media"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid()
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      -- Carpetas por usuario, anteriores a la 020.
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can read chat media" ON storage.objects;
CREATE POLICY "Members can read chat media"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

-- ------------------------------------------------------------
-- 4. Token del webhook, con el mismo formato que el relleno de la 044.
-- ------------------------------------------------------------

ALTER TABLE public.whatsapp_config
  ALTER COLUMN webhook_token SET DEFAULT replace(gen_random_uuid()::text, '-', '');

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('070', 'supabase/migrations/070_tenant_isolation.sql')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ############################################################
-- ##  071_member_offboarding.sql
-- ############################################################

-- ============================================================
-- 071_member_offboarding
--
-- Dar de baja a un miembro revoca las claves API que creó en la empresa y
-- deja sin asignar sus conversaciones. El resto de la función es el de la
-- 061: devuelve lo mismo y con los mismos códigos de error, así que sirve a
-- la aplicación desplegada antes y después de esta entrega. Idempotente.
--
-- No toca bajas anteriores: revisar las claves de quien ya salió es una
-- decisión de cada empresa.
-- ============================================================

CREATE OR REPLACE FUNCTION public.remove_account_member(
  p_user_id UUID
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_name TEXT;
  v_target_email TEXT;
  v_new_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id
  INTO v_caller_account_id
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_account_permission(v_caller_account_id, 'members.manage') THEN
    RAISE EXCEPTION 'Member management is disabled for this role' USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot remove yourself; transfer ownership or leave the account instead'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role, full_name, email
  INTO v_target_account_id, v_target_role, v_target_name, v_target_email
  FROM profiles
  WHERE user_id = p_user_id FOR UPDATE;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.can_manage_account_role(v_caller_account_id, v_target_role) THEN
    RAISE EXCEPTION 'Target role is outside your authority' USING ERRCODE = '42501';
  END IF;

  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_target_name, ''), v_target_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner'
  WHERE user_id = p_user_id;

  -- Lo que actuaba en nombre de esa persona deja de hacerlo. La clave no se
  -- borra: conserva el registro de quién la creó y cuándo dejó de valer.
  UPDATE api_keys
  SET revoked_at = NOW()
  WHERE account_id = v_caller_account_id
    AND created_by = p_user_id
    AND revoked_at IS NULL;

  -- Sus chats vuelven a la cola sin asignar.
  UPDATE conversations
  SET assigned_agent_id = NULL
  WHERE account_id = v_caller_account_id
    AND assigned_agent_id = p_user_id;

  RETURN v_new_account_id;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_account_member(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_account_member(UUID) TO authenticated;

INSERT INTO public.schema_release (version, bundle)
VALUES ('071', 'supabase/migrations/071_member_offboarding.sql')
ON CONFLICT (version) DO NOTHING;

-- ############################################################
-- ##  072_broadcast_flow_roles.sql
-- ############################################################

BEGIN;
-- 072_broadcast_flow_roles
--
-- La base pide el mismo rol que la API y la interfaz:
--   campañas  admin o propietario.
--   flujos    admin o propietario, y solo a través de la API, que valida el
--             flujo antes de activarlo y escribe con service_role.
-- Leer no cambia: cualquier miembro sigue viendo campañas y flujos.
--
-- Se aplica DESPUÉS de desplegar la interfaz que oculta estas acciones a los
-- demás roles. Se puede ejecutar más de una vez.

SET LOCAL lock_timeout = '3s';

ALTER POLICY broadcasts_insert ON public.broadcasts
  WITH CHECK (public.is_account_member(account_id, 'admin'));
ALTER POLICY broadcasts_update ON public.broadcasts
  USING (public.is_account_member(account_id, 'admin'));
ALTER POLICY broadcasts_delete ON public.broadcasts
  USING (public.is_account_member(account_id, 'admin'));
ALTER POLICY broadcast_recipients_modify ON public.broadcast_recipients
  USING (EXISTS (
    SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND public.is_account_member(b.account_id, 'admin')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND public.is_account_member(b.account_id, 'admin')
  ));

ALTER POLICY flows_insert ON public.flows
  WITH CHECK (public.is_account_member(account_id, 'admin'));
ALTER POLICY flows_update ON public.flows
  USING (public.is_account_member(account_id, 'admin'));
ALTER POLICY flows_delete ON public.flows
  USING (public.is_account_member(account_id, 'admin'));
ALTER POLICY flow_nodes_modify ON public.flow_nodes
  USING (EXISTS (
    SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND public.is_account_member(f.account_id, 'admin')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND public.is_account_member(f.account_id, 'admin')
  ));

-- Igual que las automatizaciones desde la 061.
REVOKE INSERT, UPDATE, DELETE ON public.flows, public.flow_nodes FROM anon, authenticated;

INSERT INTO public.schema_release (version, bundle)
VALUES ('072', 'supabase/migrations/072_broadcast_flow_roles.sql')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ############################################################
-- ##  073_tenant_references.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 073_tenant_references
--
-- Una fila y todo lo que referencia pertenecen a la misma empresa:
--
--   1. Referencias: se comprueban al crear la fila o al cambiar la columna.
--      Las filas que ya existen no se revisan ni se bloquean.
--   2. Lectura retirada: cinco tablas más respetan los permisos por empresa.
--   3. `members.manage` y `contacts.export` los delega solo el propietario.
--   4. Archivos: los adjuntos de la empresa los escribe quien puede operar
--      (agente o superior) y el listado de logotipos lo lee su empresa. Las
--      URL públicas no pasan por estas políticas.
--
-- Va antes del despliegue: funciona con la aplicación desplegada hoy y con la
-- instalación anterior. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';
-- En el mismo orden que al guardar un mensaje: con tráfico, el orden contrario
-- puede cancelar ese guardado.
LOCK TABLE public.messages, public.conversations IN SHARE ROW EXCLUSIVE MODE;

-- ------------------------------------------------------------
-- 1. Referencias
-- ------------------------------------------------------------

-- Empresa de una fila referenciada; NULL si no existe. `user` busca por
-- usuario y `profile` por perfil.
CREATE OR REPLACE FUNCTION public.reference_account(p_kind text, p_id uuid)
RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  CASE p_kind
    WHEN 'user' THEN RETURN (SELECT account_id FROM public.profiles WHERE user_id = p_id);
    WHEN 'profile' THEN RETURN (SELECT account_id FROM public.profiles WHERE id = p_id);
    WHEN 'contact' THEN RETURN (SELECT account_id FROM public.contacts WHERE id = p_id);
    WHEN 'conversation' THEN RETURN (SELECT account_id FROM public.conversations WHERE id = p_id);
    WHEN 'message' THEN RETURN (
      SELECT c.account_id FROM public.messages m
      JOIN public.conversations c ON c.id = m.conversation_id WHERE m.id = p_id);
    WHEN 'tag' THEN RETURN (SELECT account_id FROM public.tags WHERE id = p_id);
    WHEN 'custom_field' THEN RETURN (SELECT account_id FROM public.custom_fields WHERE id = p_id);
    WHEN 'pipeline' THEN RETURN (SELECT account_id FROM public.pipelines WHERE id = p_id);
    WHEN 'stage' THEN RETURN (
      SELECT p.account_id FROM public.pipeline_stages s
      JOIN public.pipelines p ON p.id = s.pipeline_id WHERE s.id = p_id);
    WHEN 'broadcast' THEN RETURN (SELECT account_id FROM public.broadcasts WHERE id = p_id);
    WHEN 'ad_account' THEN RETURN (SELECT account_id FROM public.ad_accounts WHERE id = p_id);
    WHEN 'ad_campaign' THEN RETURN (SELECT account_id FROM public.ad_campaigns WHERE id = p_id);
    WHEN 'document' THEN RETURN (SELECT account_id FROM public.ai_knowledge_documents WHERE id = p_id);
  END CASE;
END;
$$;
REVOKE ALL ON FUNCTION public.reference_account(text, uuid) FROM PUBLIC, anon, authenticated;

-- Argumentos: primero la columna que da la empresa de la fila (`account_id`, o
-- `columna:tipo` si la hereda de un padre) y después cada referencia.
CREATE OR REPLACE FUNCTION public.enforce_same_account()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := to_jsonb(OLD);
  v_owner text[] := string_to_array(TG_ARGV[0], ':');
  v_account uuid;
  v_ref text[];
  v_id uuid;
BEGIN
  FOR i IN 1 .. TG_NARGS - 1 LOOP
    v_ref := string_to_array(TG_ARGV[i], ':');
    v_id := v_new ->> v_ref[1];
    CONTINUE WHEN v_id IS NULL;
    -- Lo que no cambia no se revisa: una fila antigua se puede seguir editando.
    CONTINUE WHEN TG_OP = 'UPDATE'
      AND v_new -> v_ref[1] = v_old -> v_ref[1]
      AND v_new -> v_owner[1] = v_old -> v_owner[1];

    IF v_account IS NULL THEN
      v_account := v_new ->> v_owner[1];
      IF v_owner[2] IS NOT NULL THEN
        v_account := public.reference_account(v_owner[2], v_account);
      END IF;
    END IF;
    CONTINUE WHEN public.reference_account(v_ref[2], v_id) = v_account;

    -- Un flujo o una automatización puede conservar como responsable a quien ya
    -- salió. El servidor sigue y la fila queda sin asignar, como en una baja.
    IF v_ref[2] IN ('user', 'profile') AND auth.uid() IS NULL THEN
      NEW := jsonb_populate_record(NEW, jsonb_build_object(v_ref[1], NULL));
      CONTINUE;
    END IF;

    -- El mismo error que si no existiera: no dice si es de otra empresa.
    RAISE EXCEPTION '%.% does not reference a row of this account', TG_TABLE_NAME, v_ref[1]
      USING ERRCODE = 'foreign_key_violation';
  END LOOP;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_same_account() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('conversations', 'account_id', ARRAY['contact_id:contact', 'assigned_agent_id:user']),
    ('messages', 'conversation_id:conversation', ARRAY['reply_to_message_id:message']),
    ('message_reactions', 'message_id:message', ARRAY['conversation_id:conversation']),
    ('contact_notes', 'account_id', ARRAY['contact_id:contact']),
    ('contact_tags', 'contact_id:contact', ARRAY['tag_id:tag']),
    ('contact_custom_values', 'contact_id:contact', ARRAY['custom_field_id:custom_field']),
    ('deals', 'account_id', ARRAY['contact_id:contact', 'conversation_id:conversation',
      'pipeline_id:pipeline', 'stage_id:stage', 'assigned_to:profile']),
    ('broadcast_recipients', 'broadcast_id:broadcast', ARRAY['contact_id:contact']),
    ('ad_campaigns', 'account_id', ARRAY['ad_account_id:ad_account']),
    ('ad_metrics_daily', 'account_id', ARRAY['campaign_id:ad_campaign']),
    ('tracked_links', 'account_id', ARRAY['campaign_id:ad_campaign']),
    ('ai_knowledge_chunks', 'account_id', ARRAY['document_id:document'])
  ) AS items(tablename, owner_column, refs)
  LOOP
    -- OR REPLACE no bloquea las lecturas, a diferencia de DROP TRIGGER.
    EXECUTE format(
      'CREATE OR REPLACE TRIGGER enforce_same_account BEFORE INSERT OR UPDATE OF %s ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.enforce_same_account(%s)',
      (SELECT string_agg(quote_ident(split_part(c, ':', 1)), ', ') FROM unnest(item.owner_column || item.refs) c),
      item.tablename,
      (SELECT string_agg(quote_literal(c), ', ') FROM unnest(item.owner_column || item.refs) c));
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 2. Lectura retirada: la misma capa restrictiva de la 061.
-- ------------------------------------------------------------

DO $$
DECLARE
  item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('attribution_events', 'account_id', 'contacts.read'),
    ('broadcast_recipients', '(SELECT account_id FROM public.broadcasts WHERE id = broadcast_recipients.broadcast_id)', 'contacts.read'),
    ('automation_logs', 'account_id', 'conversations.read'),
    ('ai_usage_log', 'account_id', 'reports.read'),
    ('member_presence', 'account_id', 'members.read')
  ) AS items(tablename, account_expression, permission)
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS workspace_read ON public.%I', item.tablename);
    EXECUTE format(
      'CREATE POLICY workspace_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated
         USING ((%s) = (SELECT public.permitted_account(%L)))',
      item.tablename, item.account_expression, item.permission);
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 3. Permisos que por defecto son del propietario: los delega él.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_workspace_permission_settings(target_account_id uuid)
RETURNS TABLE (
  permission text, role public.account_role_enum, default_allowed boolean,
  override_allowed boolean, configurable boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT rule.permission, roles.role,
    public.account_role_rank(roles.role) >= public.account_role_rank(rule.default_min_role),
    overrides.allowed,
    public.account_role_rank(roles.role) >= public.account_role_rank(rule.grant_min_role)
      AND (rule.default_min_role <> 'owner' OR public.is_account_member(target_account_id, 'owner'))
  FROM public.workspace_permission_rules rule
  CROSS JOIN unnest(enum_range(NULL::public.account_role_enum)) roles(role)
  LEFT JOIN public.workspace_role_permissions overrides
    ON overrides.account_id = target_account_id
    AND overrides.role = roles.role AND overrides.permission = rule.permission
  WHERE roles.role <> 'owner' AND public.is_account_member(target_account_id, 'admin');
$$;

CREATE OR REPLACE FUNCTION public.set_workspace_role_permission(
  target_account_id uuid, target_role public.account_role_enum, target_permission text, target_allowed boolean
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_account_member(target_account_id, 'admin') THEN
    RAISE EXCEPTION 'Permission settings require an administrator' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.workspace_permission_rules rule
    WHERE rule.permission = target_permission
      AND target_role <> 'owner'
      AND public.account_role_rank(target_role) >= public.account_role_rank(rule.grant_min_role)
  ) THEN
    RAISE EXCEPTION 'Invalid permission for the selected role' USING ERRCODE = '22023';
  END IF;
  IF NOT public.is_account_member(target_account_id, 'owner') AND EXISTS (
    SELECT 1 FROM public.workspace_permission_rules rule
    WHERE rule.permission = target_permission AND rule.default_min_role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Only the owner can delegate this permission' USING ERRCODE = '42501';
  END IF;
  IF target_allowed IS NULL THEN
    DELETE FROM public.workspace_role_permissions
    WHERE account_id = target_account_id AND role = target_role AND permission = target_permission;
  ELSE
    INSERT INTO public.workspace_role_permissions (account_id, role, permission, allowed, updated_by)
      VALUES (target_account_id, target_role, target_permission, target_allowed, auth.uid())
      ON CONFLICT (account_id, role, permission) DO UPDATE
      SET allowed = EXCLUDED.allowed, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.get_workspace_permission_settings(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_workspace_permission_settings(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.set_workspace_role_permission(uuid, public.account_role_enum, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_workspace_role_permission(uuid, public.account_role_enum, text, boolean)
  TO authenticated;

-- ------------------------------------------------------------
-- 4. Archivos
-- ------------------------------------------------------------

DROP POLICY IF EXISTS "Members can upload chat media" ON storage.objects;
CREATE POLICY "Members can upload chat media"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can update chat media" ON storage.objects;
CREATE POLICY "Members can update chat media"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can delete chat media" ON storage.objects;
CREATE POLICY "Members can delete chat media"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

-- `flow-media` conserva las carpetas por usuario anteriores a la 020.
DROP POLICY IF EXISTS "Members can upload flow media" ON storage.objects;
CREATE POLICY "Members can upload flow media"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can update flow media" ON storage.objects;
CREATE POLICY "Members can update flow media"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can delete flow media" ON storage.objects;
CREATE POLICY "Members can delete flow media"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid() AND p.account_role <> 'viewer'
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Brand assets are publicly readable" ON storage.objects;
DROP POLICY IF EXISTS "Members can read brand assets" ON storage.objects;
CREATE POLICY "Members can read brand assets"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'brand-assets'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('073', 'supabase/migrations/073_tenant_references.sql')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ############################################################
-- ##  074_server_only_writes.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 074_server_only_writes
--
-- Los mensajes y la conexión de WhatsApp los escribe solo el servidor, que
-- comprueba el rol, verifica con Meta y fija el autor. La lectura no cambia.
--
-- DESPUÉS de desplegar la versión que escribe desde el servidor y con la
-- instalación anterior apagada: las versiones previas envían el mensaje a Meta
-- y no podrían guardarlo. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

REVOKE INSERT, UPDATE, DELETE ON public.messages, public.whatsapp_config
  FROM PUBLIC, anon, authenticated;

-- Puente para la instalación anterior (docs/deploy/wacrm-next-3-compat-open.sql).
-- Daba lectura de tabla entera; al retirarlo quedan las columnas que cada
-- migración concedió, sean las que sean. Sin puente, esto no hace nada.
DROP POLICY IF EXISTS whatsapp_config_select_compat ON public.whatsapp_config;

DO $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT c.oid::regclass AS tabla, c.relname, (
      SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum)
      FROM pg_attribute a, aclexplode(a.attacl) g
      WHERE a.attrelid = c.oid AND NOT a.attisdropped
        AND g.grantee = 'authenticated'::regrole AND g.privilege_type = 'SELECT'
    ) AS columnas
    FROM pg_class c
    WHERE c.oid IN ('public.ai_configs'::regclass, 'public.ad_accounts'::regclass, 'public.call_sessions'::regclass)
      AND has_table_privilege('authenticated', c.oid, 'SELECT')
  LOOP
    EXECUTE format('REVOKE SELECT ON %s FROM PUBLIC, anon, authenticated', item.tabla);
    IF item.relname = 'ai_configs' THEN
      REVOKE INSERT, UPDATE, DELETE ON public.ai_configs FROM PUBLIC, anon, authenticated;
    END IF;
    IF item.columnas IS NOT NULL THEN
      EXECUTE format('GRANT SELECT (%s) ON %s TO authenticated', item.columnas, item.tabla);
    END IF;
  END LOOP;
END;
$$;

INSERT INTO public.schema_release (version, bundle)
VALUES ('074', 'supabase/migrations/074_server_only_writes.sql')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ############################################################
-- ##  075_inbound_integrity.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 075_inbound_integrity
--
-- Lo que WhatsApp avisa queda guardado una vez y en orden:
--
--   1. El estado de un mensaje solo avanza, dentro de su empresa, y un
--      fallo conserva el motivo que da Meta.
--   2. Un estado que llega antes que su mensaje espera en
--      `pending_message_statuses` y se aplica al guardarlo.
--   3. Guardar un mensaje del cliente, actualizar su chat y decidir si es
--      el primero es una sola operación.
--
-- Se aplica ANTES de desplegar. Solo añade: la aplicación anterior sigue
-- escribiendo como hasta ahora. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Motivo del fallo. En campañas va a `error_message`, que ya existe.
-- ------------------------------------------------------------

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS error_code integer,
  ADD COLUMN IF NOT EXISTS error_title text,
  ADD COLUMN IF NOT EXISTS error_details text;

COMMENT ON COLUMN public.messages.error_code IS
  'Código de Meta cuando status = failed (075).';

-- ------------------------------------------------------------
-- 2. Escala de estados, común a mensajes y destinatarios de campaña.
--    Solo falla lo que aún no se entregó, y un fallo es definitivo.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.message_status_advances(p_from text, p_to text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_from = 'failed' THEN false
    WHEN p_to = 'failed' THEN p_from IN ('pending', 'sending', 'sent')
    ELSE coalesce(
      array_position(ARRAY['sent', 'delivered', 'read', 'replied'], p_to)
        > coalesce(array_position(ARRAY['sent', 'delivered', 'read', 'replied'], p_from), 0),
      false)
  END;
$$;

-- ------------------------------------------------------------
-- 3. Estados que llegan antes que su mensaje
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.pending_message_statuses (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  wamid text NOT NULL,
  status text NOT NULL,
  status_at timestamptz NOT NULL,
  error_code integer,
  error_title text,
  error_details text,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, wamid)
);

COMMENT ON TABLE public.pending_message_statuses IS
  'Estados de WhatsApp cuyo mensaje aún no está guardado. Se consumen al guardarlo y caducan al día (075).';

CREATE INDEX IF NOT EXISTS pending_message_statuses_received
  ON public.pending_message_statuses (account_id, received_at);

ALTER TABLE public.pending_message_statuses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pending_message_statuses FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pending_message_statuses TO service_role;

-- Quien aplica un estado y quien guarda el mensaje toman el mismo cerrojo:
-- el segundo siempre ve lo que hizo el primero.
CREATE OR REPLACE FUNCTION public.lock_message_status(p_account uuid, p_wamid text)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  SELECT pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_account::text || ':' || p_wamid, 75));
$$;

CREATE OR REPLACE FUNCTION public.message_failure_text(p_code integer, p_title text, p_details text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT nullif(concat_ws(': ',
    nullif(concat_ws(' ', '[' || p_code || ']', p_title), ''), p_details), '');
$$;

-- Devuelve las conversaciones cuyo mensaje ha quedado en `p_status`.
CREATE OR REPLACE FUNCTION public.apply_message_status(
  p_account uuid,
  p_wamid text,
  p_status text,
  p_at timestamptz DEFAULT now(),
  p_error_code integer DEFAULT NULL,
  p_error_title text DEFAULT NULL,
  p_error_details text DEFAULT NULL
) RETURNS SETOF uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_failed boolean := p_status = 'failed';
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('sent', 'delivered', 'read', 'failed') THEN
    RETURN;
  END IF;
  PERFORM public.lock_message_status(p_account, p_wamid);

  -- `message_id` no es único: cada número tiene los suyos (009).
  UPDATE public.messages m
    SET status = p_status,
        error_code = CASE WHEN v_failed THEN p_error_code ELSE m.error_code END,
        error_title = CASE WHEN v_failed THEN p_error_title ELSE m.error_title END,
        error_details = CASE WHEN v_failed THEN p_error_details ELSE m.error_details END
    FROM public.conversations c
    WHERE m.message_id = p_wamid AND m.sender_type <> 'customer'
      AND c.id = m.conversation_id AND c.account_id = p_account
      AND public.message_status_advances(m.status, p_status);

  UPDATE public.broadcast_recipients r
    SET status = p_status,
        sent_at = CASE WHEN p_status = 'sent' THEN p_at ELSE r.sent_at END,
        delivered_at = CASE WHEN p_status = 'delivered' THEN p_at ELSE r.delivered_at END,
        read_at = CASE WHEN p_status = 'read' THEN p_at ELSE r.read_at END,
        error_message = CASE WHEN v_failed
          THEN coalesce(public.message_failure_text(p_error_code, p_error_title, p_error_details), r.error_message)
          ELSE r.error_message END
    FROM public.broadcasts b
    WHERE r.whatsapp_message_id = p_wamid
      AND b.id = r.broadcast_id AND b.account_id = p_account
      AND public.message_status_advances(r.status, p_status);

  IF NOT EXISTS (
    SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.message_id = p_wamid AND c.account_id = p_account
  ) AND NOT EXISTS (
    SELECT 1 FROM public.broadcast_recipients r JOIN public.broadcasts b ON b.id = r.broadcast_id
    WHERE r.whatsapp_message_id = p_wamid AND b.account_id = p_account
  ) THEN
    INSERT INTO public.pending_message_statuses AS p
      (account_id, wamid, status, status_at, error_code, error_title, error_details)
    VALUES (p_account, p_wamid, p_status, coalesce(p_at, now()), p_error_code, p_error_title, p_error_details)
    ON CONFLICT (account_id, wamid) DO UPDATE
      SET status = EXCLUDED.status, status_at = EXCLUDED.status_at, error_code = EXCLUDED.error_code,
          error_title = EXCLUDED.error_title, error_details = EXCLUDED.error_details, received_at = now()
      WHERE public.message_status_advances(p.status, EXCLUDED.status);

    -- Mensajes que esta empresa envió desde otra herramienta: nunca se guardan.
    DELETE FROM public.pending_message_statuses p
      USING (
        SELECT account_id, wamid FROM public.pending_message_statuses
        WHERE account_id = p_account AND received_at < now() - interval '1 day'
        ORDER BY received_at LIMIT 100 FOR UPDATE SKIP LOCKED
      ) expired
      WHERE p.account_id = expired.account_id AND p.wamid = expired.wamid;
    RETURN;
  END IF;

  RETURN QUERY
    SELECT m.conversation_id FROM public.messages m
    JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.message_id = p_wamid AND m.sender_type <> 'customer'
      AND c.account_id = p_account AND m.status = p_status;
END;
$$;

-- SECURITY DEFINER: quien guarda el mensaje puede ser el navegador de un
-- miembro, que no lee la tabla de estados en espera.
CREATE OR REPLACE FUNCTION public.apply_pending_message_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid;
  v_pending public.pending_message_statuses%ROWTYPE;
BEGIN
  IF NEW.message_id IS NULL OR NEW.sender_type = 'customer' OR NEW.content_type = 'call' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.message_id IS NOT DISTINCT FROM OLD.message_id THEN
    RETURN NEW;
  END IF;

  SELECT account_id INTO v_account FROM public.conversations WHERE id = NEW.conversation_id;
  IF v_account IS NULL THEN RETURN NEW; END IF;

  PERFORM public.lock_message_status(v_account, NEW.message_id);
  DELETE FROM public.pending_message_statuses
    WHERE account_id = v_account AND wamid = NEW.message_id
    RETURNING * INTO v_pending;
  IF FOUND AND public.message_status_advances(NEW.status, v_pending.status) THEN
    NEW.status := v_pending.status;
    NEW.error_code := v_pending.error_code;
    NEW.error_title := v_pending.error_title;
    NEW.error_details := v_pending.error_details;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_pending_recipient_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid;
  v_pending public.pending_message_statuses%ROWTYPE;
BEGIN
  IF NEW.whatsapp_message_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.whatsapp_message_id IS NOT DISTINCT FROM OLD.whatsapp_message_id THEN
    RETURN NEW;
  END IF;

  SELECT account_id INTO v_account FROM public.broadcasts WHERE id = NEW.broadcast_id;
  IF v_account IS NULL THEN RETURN NEW; END IF;

  PERFORM public.lock_message_status(v_account, NEW.whatsapp_message_id);
  DELETE FROM public.pending_message_statuses
    WHERE account_id = v_account AND wamid = NEW.whatsapp_message_id
    RETURNING * INTO v_pending;
  IF FOUND AND public.message_status_advances(NEW.status, v_pending.status) THEN
    NEW.status := v_pending.status;
    CASE v_pending.status
      WHEN 'delivered' THEN NEW.delivered_at := v_pending.status_at;
      WHEN 'read' THEN NEW.read_at := v_pending.status_at;
      WHEN 'failed' THEN NEW.error_message := coalesce(public.message_failure_text(
        v_pending.error_code, v_pending.error_title, v_pending.error_details), NEW.error_message);
      ELSE NULL;
    END CASE;
  END IF;
  RETURN NEW;
END;
$$;

-- El nombre importa: corre antes que `prepare_inbox_message`, que bloquea la
-- conversación, para que todos tomen los cerrojos en el mismo orden.
DROP TRIGGER IF EXISTS apply_pending_message_status ON public.messages;
CREATE TRIGGER apply_pending_message_status
  BEFORE INSERT OR UPDATE OF message_id ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.apply_pending_message_status();

DROP TRIGGER IF EXISTS apply_pending_recipient_status ON public.broadcast_recipients;
CREATE TRIGGER apply_pending_recipient_status
  BEFORE INSERT OR UPDATE OF whatsapp_message_id ON public.broadcast_recipients
  FOR EACH ROW EXECUTE FUNCTION public.apply_pending_recipient_status();

-- ------------------------------------------------------------
-- 4. Guardar un mensaje del cliente
-- ------------------------------------------------------------

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS first_inbound_at timestamptz;

-- Sin relleno masivo: actualizar todas las conversaciones cambiaría su
-- `updated_at` y avisaría a todas las bandejas abiertas.
COMMENT ON COLUMN public.conversations.first_inbound_at IS
  'Primer mensaje del cliente. Se completa con el primero que llega desde la 075; NULL no significa que nunca escribiera.';

-- Devuelve si es el primer mensaje del cliente en esta conversación. Una
-- entrega repetida falla con 23505, como hace `prepare_inbox_message`.
CREATE OR REPLACE FUNCTION public.record_inbound_message(
  p_account uuid,
  p_conversation uuid,
  p_wamid text,
  p_at timestamptz,
  p_content_type text,
  p_content_text text,
  p_preview text,
  p_media_url text DEFAULT NULL,
  p_reply_to uuid DEFAULT NULL,
  p_interactive_reply_id text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_first boolean;
BEGIN
  SELECT c.first_inbound_at IS NULL INTO v_first
    FROM public.conversations c
    WHERE c.id = p_conversation AND c.account_id = p_account
    FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conversation not found' USING ERRCODE = 'P0002';
  END IF;
  v_first := v_first AND NOT EXISTS (
    SELECT 1 FROM public.messages m WHERE m.conversation_id = p_conversation AND m.sender_type = 'customer');

  INSERT INTO public.messages (conversation_id, sender_type, content_type, content_text, media_url,
    message_id, status, created_at, reply_to_message_id, interactive_reply_id)
  VALUES (p_conversation, 'customer', p_content_type, p_content_text, p_media_url,
    p_wamid, 'delivered', p_at, p_reply_to, p_interactive_reply_id);

  UPDATE public.conversations c
    SET last_message_text = p_preview,
        last_message_at = now(),
        updated_at = now(),
        first_inbound_at = coalesce(c.first_inbound_at, (
          SELECT min(m.created_at) FROM public.messages m
          WHERE m.conversation_id = p_conversation AND m.sender_type = 'customer'))
    WHERE c.id = p_conversation;

  -- Quien vuelve a escribir termina el aplazamiento: el equipo lo esperaba.
  -- Los demás chats pendientes o cerrados conservan su estado.
  UPDATE public.conversations
    SET status = 'open', snoozed_until = NULL
    WHERE id = p_conversation AND status = 'pending' AND snoozed_until IS NOT NULL;

  RETURN v_first;
END;
$$;

-- ------------------------------------------------------------
-- 5. Solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.message_status_advances(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lock_message_status(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.message_failure_text(integer, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_message_status(uuid, text, text, timestamptz, integer, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_pending_message_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_pending_recipient_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_inbound_message(uuid, uuid, text, timestamptz, text, text, text, text, uuid, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.message_status_advances(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.lock_message_status(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.message_failure_text(integer, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_message_status(uuid, text, text, timestamptz, integer, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_inbound_message(uuid, uuid, text, timestamptz, text, text, text, text, uuid, text) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('075', 'supabase/migrations/075_inbound_integrity.sql')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ############################################################
-- ##  076_predictable_ai.sql
-- ############################################################

BEGIN;
-- 076_predictable_ai
--
-- La IA dice por qué contesta o calla, y calla cuando debe:
--   1. `ai_reply_dispatches` guarda resultado, motivo y código de error de cada
--      mensaje entrante, también de los que no llegan a generar nada.
--   2. `reserve_ai_reply` no envía si una persona ya contestó.
--   3. `transfer_ai_request` pasa el chat a una persona en un solo paso, sea
--      cual sea el orden en que se procesen los mensajes.
--   4. Un fallo técnico pausa 15 minutos, no hasta el día siguiente.
--   5. `transfer_flow_conversation`: la transferencia de un flujo también pausa
--      la IA y avisa al equipo.
--   6. La base de conocimiento encuentra palabras sin tilde y en singular, se
--      reindexa en una transacción y reintenta los vectores que faltan.
--   7. Retirar la autorización cancela los resúmenes de llamada pendientes.
--   8. Los resúmenes amplían la nota anterior y se reparten entre empresas.
--
-- Va ANTES de desplegar. Ninguna función cambia de firma: la aplicación
-- anterior sigue funcionando. Se puede ejecutar más de una vez.
--
-- Por qué calló la IA, por empresa, en los últimos 7 días:
--   SELECT account_id, outcome, reason, error_code, count(*)
--   FROM public.ai_reply_dispatches
--   WHERE created_at > now() - interval ’7 days’
--   GROUP BY 1, 2, 3, 4 ORDER BY 1, 5 DESC;
-- `outcome` nulo: empezó y no terminó (el proceso se detuvo a medias).

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Resultado de cada mensaje
-- ------------------------------------------------------------
ALTER TABLE public.ai_reply_dispatches
  ADD COLUMN IF NOT EXISTS outcome text CHECK (outcome ~ '^[a-z_]{1,40}$'),
  ADD COLUMN IF NOT EXISTS reason text CHECK (reason ~ '^[a-z_]{1,40}$'),
  ADD COLUMN IF NOT EXISTS error_code text CHECK (char_length(error_code) <= 60),
  ADD COLUMN IF NOT EXISTS claimed boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS created_at timestamptz,
  ADD COLUMN IF NOT EXISTS finished_at timestamptz;
UPDATE public.ai_reply_dispatches SET created_at = activity_at WHERE created_at IS NULL;
ALTER TABLE public.ai_reply_dispatches
  ALTER COLUMN created_at SET DEFAULT now(),
  ALTER COLUMN created_at SET NOT NULL;

COMMENT ON COLUMN public.ai_reply_dispatches.outcome IS
  'replied, transferred, failed, ai_off, automation_active, attachment_unsupported, assigned, paused, human_replied, superseded, outdated, too_old, reply_limit, rate_limited, empty_context, contact_unavailable';
COMMENT ON COLUMN public.ai_reply_dispatches.claimed IS
  'false: se descartó antes de empezar; el mismo mensaje todavía podría atenderse';

CREATE INDEX IF NOT EXISTS ai_reply_dispatches_account_created
  ON public.ai_reply_dispatches(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_reply_dispatches_conversation_created
  ON public.ai_reply_dispatches(conversation_id, created_at DESC);

-- Anota un mensaje que no llegó a empezar. Nunca pisa uno en curso o terminado.
CREATE OR REPLACE FUNCTION public.record_ai_reply_skip(
  p_account uuid, p_conversation uuid, p_kind text, p_source text,
  p_activity timestamptz, p_outcome text, p_reason text DEFAULT NULL, p_error_code text DEFAULT NULL
) RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.ai_reply_dispatches AS d
    (account_id, conversation_id, source_kind, source_id, activity_at, claimed, outcome, reason, error_code, finished_at)
  SELECT c.account_id, c.id, p_kind, p_source, least(p_activity, now()), false, p_outcome, p_reason, p_error_code, now()
  FROM public.conversations c WHERE c.id = p_conversation AND c.account_id = p_account
  ON CONFLICT (account_id, conversation_id, source_kind, source_id) DO UPDATE
    SET outcome = excluded.outcome, reason = excluded.reason, error_code = excluded.error_code,
        finished_at = excluded.finished_at
    WHERE NOT d.claimed;
$$;

-- ------------------------------------------------------------
-- 2 y 4. Empezar y reservar
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.begin_ai_reply(
  p_account uuid, p_conversation uuid, p_contact uuid, p_kind text,
  p_source text, p_activity timestamptz
) RETURNS TABLE(dispatch_id uuid, decision text, reply_count integer)
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  cfg public.ai_configs%ROWTYPE;
  job_id uuid;
  renew boolean;
  activity timestamptz := least(p_activity, now());
  skip text;
BEGIN
  SELECT * INTO c FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account AND contact_id = p_contact FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO cfg FROM public.ai_configs
    WHERE account_id = p_account AND is_active AND auto_reply_enabled;
  skip := CASE
    WHEN cfg.account_id IS NULL THEN 'ai_off'
    WHEN c.assigned_agent_id IS NOT NULL THEN 'assigned'
    WHEN NOT EXISTS (SELECT 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account)
      THEN 'contact_unavailable'
    WHEN c.ai_last_inbound_at > activity THEN 'outdated'
    WHEN activity < now() - interval '24 hours' THEN 'too_old'
  END;
  IF skip IS NOT NULL THEN
    PERFORM public.record_ai_reply_skip(p_account, p_conversation, p_kind, p_source, activity, skip);
    RETURN;
  END IF;
  renew := c.ai_last_inbound_at IS NOT NULL
    AND c.ai_last_inbound_at <= activity - make_interval(hours => cfg.auto_reply_reset_hours);

  -- A pause without a recorded reason is protected too.
  IF c.ai_autoreply_disabled AND (
    c.ai_pause_reason = 'commercial_closed'
    OR (c.ai_pause_reason = 'inactive' AND (p_kind = 'missed_call' OR cfg.auto_reply_resume_idle))
    OR (c.ai_pause_reason = 'reply_limit' AND (renew OR cfg.auto_reply_unlimited))
    -- El proveedor suele volver en minutos. El mismo plazo está en src/lib/ai/status.ts.
    OR (c.ai_pause_reason = 'technical' AND cfg.auto_reply_resume_idle
        AND (renew OR c.ai_paused_at <= now() - interval '15 minutes'))
  ) IS NOT TRUE THEN
    -- Trickle traffic during a quota pause restarts the inactivity timer.
    IF c.ai_pause_reason = 'reply_limit' THEN
      UPDATE public.conversations SET ai_last_inbound_at = activity WHERE id = c.id;
    END IF;
    PERFORM public.record_ai_reply_skip(p_account, p_conversation, p_kind, p_source, activity,
      'paused', coalesce(c.ai_pause_reason, 'legacy'));
    RETURN;
  END IF;

  INSERT INTO public.ai_reply_dispatches AS d (account_id, conversation_id, source_kind, source_id, activity_at)
    VALUES (p_account, p_conversation, p_kind, p_source, activity)
    ON CONFLICT (account_id, conversation_id, source_kind, source_id) DO UPDATE
      SET claimed = true, activity_at = excluded.activity_at, created_at = now(),
          outcome = NULL, reason = NULL, error_code = NULL, finished_at = NULL
      WHERE NOT d.claimed
    RETURNING d.id INTO job_id;
  IF job_id IS NULL THEN RETURN; END IF;
  IF renew THEN c.ai_reply_count := 0; END IF;

  UPDATE public.conversations SET
    ai_dispatch_id = job_id,
    ai_last_inbound_at = activity,
    ai_reply_count = c.ai_reply_count,
    ai_autoreply_disabled = false,
    ai_pause_reason = NULL,
    ai_handoff_summary = CASE WHEN c.ai_autoreply_disabled THEN NULL ELSE c.ai_handoff_summary END,
    status = CASE WHEN c.status = 'closed' THEN 'open' ELSE c.status END
    WHERE id = c.id;

  RETURN QUERY SELECT job_id,
    CASE WHEN NOT cfg.auto_reply_unlimited AND c.ai_reply_count >= cfg.auto_reply_max_per_conversation
      THEN 'limit' ELSE 'reply' END,
    c.ai_reply_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_ai_reply(
  p_account uuid, p_conversation uuid, p_dispatch uuid, p_transfer boolean
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  cfg public.ai_configs%ROWTYPE;
  denied text;
BEGIN
  SELECT * INTO c FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO cfg FROM public.ai_configs WHERE account_id = p_account AND is_active AND auto_reply_enabled;
  denied := CASE
    WHEN c.assigned_agent_id IS NOT NULL THEN 'assigned'
    WHEN c.ai_autoreply_disabled THEN 'paused'
    -- La hora de Meta viene en segundos: un mensaje del equipo cuenta desde el
    -- segundo siguiente al del cliente, o desde que empezó esta respuesta. Los
    -- envíos de la API pública no llevan autor y no cuentan como persona. Sin
    -- turno asignado, alguien lo retiró: está contestando ahora mismo.
    WHEN c.ai_dispatch_id IS NULL OR EXISTS (
      SELECT 1 FROM public.ai_reply_dispatches d
      JOIN public.messages m ON m.conversation_id = d.conversation_id
      WHERE d.id = p_dispatch AND d.conversation_id = c.id
        AND m.sender_type = 'agent' AND m.sender_id IS NOT NULL AND m.status <> 'failed'
        AND m.created_at >= least(d.created_at, d.activity_at + interval '1 second')
    ) THEN 'human_replied'
    WHEN c.ai_dispatch_id IS DISTINCT FROM p_dispatch THEN 'superseded'
    WHEN cfg.account_id IS NULL THEN 'ai_off'
    WHEN NOT p_transfer AND NOT cfg.auto_reply_unlimited
      AND c.ai_reply_count >= cfg.auto_reply_max_per_conversation THEN 'reply_limit'
  END;
  IF denied IS NOT NULL THEN
    UPDATE public.ai_reply_dispatches
      SET outcome = denied, finished_at = now(),
          reason = CASE WHEN denied = 'paused' THEN coalesce(c.ai_pause_reason, 'legacy') END
      WHERE id = p_dispatch AND conversation_id = p_conversation AND account_id = p_account AND NOT send_reserved;
    RETURN false;
  END IF;
  UPDATE public.ai_reply_dispatches SET send_reserved = true
    WHERE id = p_dispatch AND conversation_id = p_conversation AND account_id = p_account AND NOT send_reserved;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT p_transfer THEN
    UPDATE public.conversations SET ai_reply_count = least(c.ai_reply_count::bigint + 1, 2147483647)
      WHERE id = c.id;
  END IF;
  RETURN true;
END;
$$;

-- ------------------------------------------------------------
-- 3. Petición de persona, reclamo o consulta médica
-- ------------------------------------------------------------
-- Pausa el chat y avisa en la misma transacción: un mensaje posterior del
-- cliente ya no puede anular la petición. `notice` es false si una persona
-- contestó antes y el aviso al cliente sobra.
CREATE OR REPLACE FUNCTION public.transfer_ai_request(
  p_account uuid, p_conversation uuid, p_contact uuid, p_source text, p_activity timestamptz,
  p_reason text, p_summary text, p_target uuid
) RETURNS TABLE(dispatch_id uuid, notice boolean, recipients uuid[])
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  last_inbound timestamptz;
  job uuid;
  send_notice boolean;
  notified uuid[];
BEGIN
  SELECT c.ai_last_inbound_at INTO last_inbound FROM public.conversations c
    WHERE c.id = p_conversation AND c.account_id = p_account FOR UPDATE;
  -- Entregado tarde: vale igual que si fuera el último mensaje del cliente.
  SELECT b.dispatch_id INTO job FROM public.begin_ai_reply(
    p_account, p_conversation, p_contact, 'message', p_source, greatest(p_activity, last_inbound)) b;
  IF job IS NULL THEN RETURN; END IF;
  send_notice := public.reserve_ai_reply(p_account, p_conversation, job, true);
  notified := ARRAY(SELECT public.finish_ai_handoff(p_account, p_conversation, job, p_reason, p_summary, p_target));
  UPDATE public.ai_reply_dispatches SET send_reserved = true, outcome = 'transferred', reason = p_reason, finished_at = now()
    WHERE id = job;
  RETURN QUERY SELECT job, send_notice, notified;
END;
$$;

-- ------------------------------------------------------------
-- 5. Transferencia de un flujo
-- ------------------------------------------------------------
-- Devuelve a quién avisar por push. Con un destinatario nuevo, la notificación
-- de la aplicación la crea el disparador de asignación.
CREATE OR REPLACE FUNCTION public.transfer_flow_conversation(
  p_account uuid, p_conversation uuid, p_target uuid, p_summary text
) RETURNS SETOF uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  team uuid[];
BEGIN
  SELECT * INTO c FROM public.conversations WHERE id = p_conversation AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  team := ARRAY(SELECT p.user_id FROM public.profiles p WHERE p.account_id = p_account
    AND p.account_role::text IN ('agent','supervisor','admin','owner'));
  IF NOT (p_target = ANY (team)) THEN p_target := NULL; END IF;

  UPDATE public.conversations SET
    status = 'pending',
    updated_at = now(),
    assigned_agent_id = coalesce(p_target, c.assigned_agent_id),
    ai_dispatch_id = NULL,
    ai_autoreply_disabled = true,
    -- Un reclamo o una pausa puesta a mano conserva su motivo.
    ai_pause_reason = CASE WHEN c.ai_autoreply_disabled
        AND c.ai_pause_reason IN ('medical', 'complaint', 'human_requested', 'manual')
      THEN c.ai_pause_reason ELSE 'needs_human' END,
    ai_handoff_summary = coalesce(nullif(btrim(p_summary), ''),
      CASE WHEN c.ai_autoreply_disabled THEN c.ai_handoff_summary END)
    WHERE id = c.id;

  IF p_target IS NOT NULL AND p_target IS DISTINCT FROM c.assigned_agent_id THEN
    RETURN NEXT p_target;
    RETURN;
  END IF;
  IF c.assigned_agent_id IS NOT NULL THEN team := ARRAY[c.assigned_agent_id]; END IF;
  INSERT INTO public.notifications(account_id, user_id, type, conversation_id, contact_id, title, body)
    SELECT p_account, member, 'ai_handoff', c.id, c.contact_id,
      'Conversación pendiente de atención', 'Revisa el motivo de la transferencia en la bandeja.'
      FROM unnest(team) AS member;
  RETURN QUERY SELECT unnest(team);
END;
$$;

REVOKE EXECUTE ON FUNCTION
  public.record_ai_reply_skip(uuid, uuid, text, text, timestamptz, text, text, text),
  public.begin_ai_reply(uuid, uuid, uuid, text, text, timestamptz),
  public.reserve_ai_reply(uuid, uuid, uuid, boolean),
  public.transfer_ai_request(uuid, uuid, uuid, text, timestamptz, text, text, uuid),
  public.transfer_flow_conversation(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.record_ai_reply_skip(uuid, uuid, text, text, timestamptz, text, text, text),
  public.begin_ai_reply(uuid, uuid, uuid, text, text, timestamptz),
  public.reserve_ai_reply(uuid, uuid, uuid, boolean),
  public.transfer_ai_request(uuid, uuid, uuid, text, timestamptz, text, text, uuid),
  public.transfer_flow_conversation(uuid, uuid, uuid, text) TO service_role;

-- ------------------------------------------------------------
-- 6. Base de conocimiento
-- ------------------------------------------------------------
-- Sin tildes y con «-ciones» en singular: el reductor español solo une
-- «devolución» con «devoluciones» cuando la tilde está puesta, y en WhatsApp
-- casi nunca lo está. Sin extensiones, para no depender de su esquema.
CREATE OR REPLACE FUNCTION public.ai_search_text(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT regexp_replace(
    normalize(regexp_replace(normalize(lower(p_text), NFD), '[̀-ͯ]', '', 'g'), NFC),
    'ciones\M', 'cion', 'g');
$$;
GRANT EXECUTE ON FUNCTION public.ai_search_text(text) TO authenticated, service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attrdef d
    JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
    WHERE d.adrelid = 'public.ai_knowledge_chunks'::regclass AND a.attname = 'fts'
      AND pg_get_expr(d.adbin, d.adrelid) LIKE '%ai_search_text%'
  ) THEN
    ALTER TABLE public.ai_knowledge_chunks DROP COLUMN IF EXISTS fts;
    ALTER TABLE public.ai_knowledge_chunks ADD COLUMN fts tsvector
      GENERATED ALWAYS AS (to_tsvector('pg_catalog.spanish'::regconfig, public.ai_search_text(content))) STORED;
  END IF;
END
$$;
CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_fts_idx ON public.ai_knowledge_chunks USING gin (fts);

CREATE OR REPLACE FUNCTION public.match_ai_knowledge_fts(
  p_account_id uuid, p_query text, p_match_count integer
) RETURNS TABLE (id uuid, content text, rank real)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT c.id, c.content, ts_rank(c.fts, q.query) AS rank
  FROM public.ai_knowledge_chunks c,
    plainto_tsquery('pg_catalog.spanish'::regconfig, public.ai_search_text(p_query)) AS q(query)
  WHERE c.account_id = p_account_id AND c.fts @@ q.query
  ORDER BY rank DESC, c.id
  LIMIT greatest(p_match_count, 0);
$$;
REVOKE ALL ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) TO authenticated, service_role;

-- Sustituye los fragmentos de un documento de una vez: si algo falla, quedan
-- los anteriores. Con los permisos de quien llama.
CREATE OR REPLACE FUNCTION public.replace_ai_knowledge_chunks(
  p_account uuid, p_document uuid, p_chunks jsonb
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, extensions, pg_temp AS $$
BEGIN
  PERFORM 1 FROM public.ai_knowledge_documents WHERE id = p_document AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Knowledge document not found' USING ERRCODE = 'P0002'; END IF;
  DELETE FROM public.ai_knowledge_chunks WHERE document_id = p_document AND account_id = p_account;
  INSERT INTO public.ai_knowledge_chunks(document_id, account_id, chunk_index, content, embedding)
    SELECT p_document, p_account, t.position - 1, t.item->>'content', (t.item->>'embedding')::vector(1536)
    FROM jsonb_array_elements(p_chunks) WITH ORDINALITY AS t(item, position);
END;
$$;
REVOKE ALL ON FUNCTION public.replace_ai_knowledge_chunks(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.replace_ai_knowledge_chunks(uuid, uuid, jsonb) TO authenticated, service_role;

-- Fragmentos sin vector en empresas con clave: un límite temporal del proveedor
-- o documentos anteriores a la clave. Tras 8 intentos espera a «Reindexar».
ALTER TABLE public.ai_knowledge_chunks
  ADD COLUMN IF NOT EXISTS embedding_attempts smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS embedding_retry_at timestamptz;
CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_missing_embedding
  ON public.ai_knowledge_chunks(account_id) WHERE embedding IS NULL;

CREATE OR REPLACE FUNCTION public.claim_ai_embedding_backlog(p_limit integer)
RETURNS TABLE(account_id uuid, id uuid, content text)
LANGUAGE sql SET search_path = '' AS $$
  WITH due AS MATERIALIZED (
    SELECT k.id, k.account_id, k.embedding_retry_at
    FROM public.ai_knowledge_chunks k
    JOIN public.ai_configs a ON a.account_id = k.account_id
    WHERE k.embedding IS NULL AND k.embedding_attempts < 8
      AND (k.embedding_retry_at IS NULL OR k.embedding_retry_at <= now())
      AND a.is_active AND a.embeddings_api_key IS NOT NULL
  ), turn AS (
    SELECT d.account_id FROM due d ORDER BY d.embedding_retry_at NULLS FIRST, d.account_id LIMIT 1
  ), batch AS (
    SELECT k.id FROM public.ai_knowledge_chunks k
    WHERE k.id IN (SELECT d.id FROM due d JOIN turn USING (account_id))
    ORDER BY k.id LIMIT greatest(1, least(p_limit, 96))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.ai_knowledge_chunks k
  SET embedding_attempts = k.embedding_attempts + 1,
      embedding_retry_at = now() + least(interval '5 minutes' * power(2, k.embedding_attempts), interval '1 day')
  FROM batch WHERE k.id = batch.id
  RETURNING k.account_id, k.id, k.content;
$$;

CREATE OR REPLACE FUNCTION public.save_ai_embeddings(p_account uuid, p_rows jsonb)
RETURNS void LANGUAGE sql SET search_path = public, extensions, pg_temp AS $$
  UPDATE public.ai_knowledge_chunks k SET embedding = (r.item->>'embedding')::vector(1536)
  FROM jsonb_array_elements(p_rows) AS r(item)
  WHERE k.id = (r.item->>'id')::uuid AND k.account_id = p_account AND k.embedding IS NULL;
$$;
REVOKE ALL ON FUNCTION public.claim_ai_embedding_backlog(integer), public.save_ai_embeddings(uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ai_embedding_backlog(integer), public.save_ai_embeddings(uuid, jsonb)
  TO service_role;

-- ------------------------------------------------------------
-- 7. Autorización de transcripciones
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_call_transcription_consent(
  p_account uuid, p_contact uuid, p_actor uuid, p_granted boolean,
  p_source text, p_reference text, p_purpose text, p_valid_until timestamptz
) RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE new_id uuid;
BEGIN
  PERFORM 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.call_transcription_consents
    (account_id, contact_id, recorded_by, granted, evidence_source, evidence_reference, purpose, valid_until)
  VALUES (p_account, p_contact, p_actor, p_granted, p_source, p_reference, p_purpose, p_valid_until)
  RETURNING id INTO new_id;

  IF NOT p_granted THEN
    -- Also when the call just ended and Meta has not delivered the text yet.
    -- Text already received is kept; only its pending summary is cancelled.
    UPDATE public.call_transcripts t SET
      state = CASE WHEN t.state = 'processing' THEN 'unavailable' ELSE t.state END,
      summary_state = 'idle', media_id = NULL, media_digest = NULL
    FROM public.call_sessions s
    WHERE s.id = t.call_session_id AND s.account_id = p_account AND s.contact_id = p_contact
      AND (t.state = 'processing' OR t.summary_state = 'pending');
  END IF;
  RETURN new_id;
END
$$;
REVOKE EXECUTE ON FUNCTION
  public.record_call_transcription_consent(uuid,uuid,uuid,boolean,text,text,text,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.record_call_transcription_consent(uuid,uuid,uuid,boolean,text,text,text,timestamptz)
  TO service_role;

-- ------------------------------------------------------------
-- 8. Resúmenes
-- ------------------------------------------------------------
-- Cuántos mensajes cubre la nota y cuántas veces se amplió sin releer todo.
ALTER TABLE public.ai_conversation_summaries
  ADD COLUMN IF NOT EXISTS covered_messages integer,
  ADD COLUMN IF NOT EXISTS extensions_since_rebuild integer NOT NULL DEFAULT 0;

-- Como `claim_ai_summary_job`, pero empieza por las empresas menos atendidas en
-- esta pasada. `p_served` lleva una entrada por trabajo ya tomado.
CREATE OR REPLACE FUNCTION public.claim_next_ai_summary_job(p_served uuid[])
RETURNS TABLE (
  conversation_id uuid, account_id uuid, request_version bigint, lease_token uuid, attempts integer
)
LANGUAGE sql SET search_path = '' AS $$
  WITH due AS (
    SELECT j.conversation_id, c.account_id
    FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    WHERE j.available_at <= now() AND (j.lease_until IS NULL OR j.lease_until <= now())
    ORDER BY coalesce(cardinality(array_positions(p_served, c.account_id)), 0), j.available_at, j.conversation_id
    LIMIT 1
    FOR UPDATE OF j SKIP LOCKED
  )
  UPDATE public.ai_summary_jobs j
  SET lease_token = gen_random_uuid(),
      lease_until = now() + interval '5 minutes',
      attempts = j.attempts + 1
  FROM due
  WHERE j.conversation_id = due.conversation_id
  RETURNING j.conversation_id, due.account_id, j.request_version, j.lease_token, j.attempts;
$$;
REVOKE ALL ON FUNCTION public.claim_next_ai_summary_job(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_next_ai_summary_job(uuid[]) TO service_role;

INSERT INTO public.schema_release (version, bundle)
VALUES ('076', 'supabase/migrations/076_predictable_ai.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  077_notification_texts.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 077_notification_texts
--
-- Los avisos de asignación los redacta un trigger, y lo hacía en inglés
-- (UI-004). La regla nueva: el aviso guarda su tipo y sus datos, y la
-- pantalla lo redacta en su idioma. Para no romper a nadie:
--
--   * `title` y `body` siguen escribiéndose, ahora en español legible. La
--     aplicación desplegada antes de esta entrega solo lee esas dos
--     columnas y sigue mostrando un aviso completo.
--   * `data` es una columna nueva con los datos del aviso (quién, con qué
--     contacto, qué negocio). Una aplicación que no la conoce la ignora:
--     `select *` y Realtime solo añaden un campo.
--   * Los avisos ya guardados no cambian de texto; solo se les rellena
--     `data` cuando el texto antiguo se puede leer sin ambigüedad.
--
-- Va antes de desplegar la aplicación. Idempotente. Ejecutar en una
-- transacción.
-- ============================================================


SET LOCAL lock_timeout = '3s';

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS data JSONB NOT NULL DEFAULT '{}'::jsonb;

-- ------------------------------------------------------------
-- 1. Conversación asignada
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_conversation_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_contact_name TEXT;
  v_actor_name TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_agent_id IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.assigned_agent_id IS NULL
       OR NEW.assigned_agent_id IS NOT DISTINCT FROM OLD.assigned_agent_id THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Una autoasignación no avisa a nadie.
  IF auth.uid() IS NOT NULL AND auth.uid() = NEW.assigned_agent_id THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
  FROM contacts WHERE id = NEW.contact_id;

  IF auth.uid() IS NOT NULL THEN
    SELECT full_name INTO v_actor_name
    FROM profiles WHERE user_id = auth.uid();
  END IF;

  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, title, body, data
  ) VALUES (
    NEW.account_id,
    NEW.assigned_agent_id,
    'conversation_assigned',
    NEW.id,
    NEW.contact_id,
    auth.uid(),
    'Conversación asignada',
    COALESCE(v_actor_name, 'Alguien') || ' te asignó una conversación con '
      || COALESCE(v_contact_name, 'un contacto'),
    jsonb_strip_nulls(jsonb_build_object(
      'actor_name', v_actor_name,
      'contact_name', v_contact_name
    ))
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Un fallo del aviso nunca debe impedir la asignación.
  RAISE WARNING 'Failed to create assignment notification for conversation %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------
-- 2. Negocio asignado
-- ------------------------------------------------------------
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

  IF auth.uid() IS NOT NULL AND auth.uid() = v_assignee_user_id THEN
    RETURN NEW;
  END IF;

  IF NEW.contact_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
    FROM contacts WHERE id = NEW.contact_id;
  END IF;

  IF auth.uid() IS NOT NULL THEN
    SELECT full_name INTO v_actor_name
    FROM profiles WHERE user_id = auth.uid();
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
    auth.uid(),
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

ALTER FUNCTION public.notify_conversation_assigned() OWNER TO postgres;
ALTER FUNCTION public.notify_deal_assigned() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.notify_conversation_assigned() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_deal_assigned() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------
-- 3. Avisos ya guardados: solo `data`, y solo si el texto antiguo se lee
--    sin ambigüedad. `title` y `body` no se tocan.
-- ------------------------------------------------------------
UPDATE public.notifications n
SET data = jsonb_strip_nulls(jsonb_build_object(
  'actor_name', NULLIF(NULLIF(m[1], 'Someone'), ''),
  'contact_name', NULLIF(NULLIF(m[2], 'a contact'), '')
))
FROM (
  SELECT id, regexp_match(body, '^(.+?) assigned you a conversation with (.+)$') AS m
  FROM public.notifications
  WHERE type = 'conversation_assigned' AND data = '{}'::jsonb AND body IS NOT NULL
) parsed
WHERE n.id = parsed.id AND parsed.m IS NOT NULL;

INSERT INTO public.schema_release (version, bundle)
VALUES ('077', 'supabase/migrations/077_notification_texts.sql')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ############################################################
-- ##  078_background_jobs.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 078_background_jobs
--
-- Cola duradera de trabajos de fondo. El trabajo queda escrito antes de
-- hacerse, así que un reinicio o un fallo lo retrasan pero no lo pierden:
--
--   1. `background_jobs`: un trabajo por fila. Quien lo toma tiene una
--      reserva con caducidad; si muere, otro lo retoma.
--   2. Con `order_key`, los trabajos de un mismo hilo van de uno en uno y en
--      orden. El que agota sus intentos queda `failed` y deja paso.
--   3. `account_job_settings`: interruptor por empresa. Sin fila, apagado.
--   4. Un mensaje entrante y el trabajo de atenderlo se guardan a la vez.
--   5. Un webhook saliente se desactiva tras un día sin responder, no tras
--      una ráfaga, y antes se avisa a los administradores.
--
-- Se aplica ANTES de desplegar. Solo añade: la aplicación anterior no usa
-- nada de esto. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Tablas
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.background_jobs (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (char_length(kind) BETWEEN 1 AND 64),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  order_key text,
  dedupe_key text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  run_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz
);

COMMENT ON TABLE public.background_jobs IS
  'Trabajos de fondo (078). Al terminar bien se borra el contenido y queda la fila, que impide repetirlo.';
COMMENT ON COLUMN public.background_jobs.order_key IS
  'Los trabajos de una empresa y tipo con la misma clave van de uno en uno y en orden de llegada.';
COMMENT ON COLUMN public.background_jobs.dedupe_key IS
  'Un solo trabajo por empresa, tipo y clave mientras exista la fila.';

CREATE UNIQUE INDEX IF NOT EXISTS background_jobs_dedupe
  ON public.background_jobs (account_id, kind, dedupe_key) WHERE dedupe_key IS NOT NULL;
-- La garantía de orden no depende solo de la función que reserva.
CREATE UNIQUE INDEX IF NOT EXISTS background_jobs_one_running
  ON public.background_jobs (account_id, kind, order_key)
  WHERE status = 'running' AND order_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS background_jobs_open
  ON public.background_jobs (kind, account_id, id) WHERE status IN ('pending', 'running');
CREATE INDEX IF NOT EXISTS background_jobs_open_order
  ON public.background_jobs (account_id, kind, order_key, id)
  WHERE status IN ('pending', 'running') AND order_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS background_jobs_due
  ON public.background_jobs (run_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS background_jobs_finished
  ON public.background_jobs (status, finished_at) WHERE status IN ('done', 'failed');

CREATE TABLE IF NOT EXISTS public.account_job_settings (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  queue_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.account_job_settings IS
  'Interruptor de la cola por empresa (078). Solo decide por dónde entra lo nuevo: lo pendiente se termina siempre.';

ALTER TABLE public.background_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_job_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.background_jobs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.account_job_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.background_jobs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.account_job_settings TO service_role;

-- ------------------------------------------------------------
-- 2. Añadir
-- ------------------------------------------------------------

-- `p_jobs`: lista de { account_id, kind, payload, order_key, dedupe_key,
-- run_at, lease_seconds }. Todos o ninguno, y en el orden de la lista. Con
-- `lease_seconds` el trabajo nace reservado para quien lo añade. No devuelve
-- los que ya existían.
CREATE OR REPLACE FUNCTION public.enqueue_background_jobs(p_jobs jsonb)
RETURNS TABLE (id bigint, account_id uuid, kind text, dedupe_key text, attempts integer, lease_token uuid, created_at timestamptz, started_at timestamptz)
LANGUAGE sql
SET search_path = ''
AS $$
  INSERT INTO public.background_jobs AS j
    (account_id, kind, payload, order_key, dedupe_key, run_at, status, attempts, lease_token, lease_until, started_at)
  SELECT (item->>'account_id')::uuid, item->>'kind', coalesce(item->'payload', '{}'::jsonb),
    item->>'order_key', item->>'dedupe_key', coalesce((item->>'run_at')::timestamptz, now()),
    CASE WHEN lease IS NULL THEN 'pending' ELSE 'running' END,
    CASE WHEN lease IS NULL THEN 0 ELSE 1 END,
    CASE WHEN lease IS NULL THEN NULL ELSE gen_random_uuid() END,
    now() + make_interval(secs => lease),
    CASE WHEN lease IS NULL THEN NULL ELSE now() END
  FROM jsonb_array_elements(p_jobs) WITH ORDINALITY AS list(item, position)
  CROSS JOIN LATERAL (SELECT (item->>'lease_seconds')::double precision AS lease) AS l
  ORDER BY position
  ON CONFLICT (account_id, kind, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
  RETURNING j.id, j.account_id, j.kind, j.dedupe_key, j.attempts, j.lease_token, j.created_at, j.started_at;
$$;

-- ------------------------------------------------------------
-- 3. Reservar, prolongar y terminar
-- ------------------------------------------------------------

-- Toma un trabajo vencido. `p_lanes` limita cada tipo en total y por empresa:
-- { "tipo": { "total": 8, "account": 3 } }. Empieza por la empresa con menos
-- trabajos en curso, para que una ráfaga de una no detenga a las demás.
CREATE OR REPLACE FUNCTION public.claim_background_job(p_lanes jsonb, p_lease_seconds double precision DEFAULT 90)
RETURNS TABLE (id bigint, account_id uuid, kind text, payload jsonb, attempts integer, lease_token uuid, created_at timestamptz, started_at timestamptz)
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_id bigint;
BEGIN
  -- Las reservas van de una en una: así los límites y el orden se deciden
  -- viendo las anteriores ya confirmadas.
  PERFORM pg_catalog.pg_advisory_xact_lock(78, 0);
  LOOP
    WITH lanes AS (
      SELECT l.key AS kind, (l.value->>'total')::integer AS total, (l.value->>'account')::integer AS per_account
      FROM jsonb_each(p_lanes) AS l
    ), busy AS (
      SELECT j.kind, j.account_id, count(*) AS n
      FROM public.background_jobs j
      WHERE j.status = 'running' AND j.lease_until > now() AND j.kind IN (SELECT lanes.kind FROM lanes)
      GROUP BY j.kind, j.account_id
    ), waiting AS (
      SELECT DISTINCT j.kind, j.account_id
      FROM public.background_jobs j
      WHERE j.status IN ('pending', 'running') AND j.kind IN (SELECT lanes.kind FROM lanes)
    )
    SELECT head.id INTO v_id
    FROM waiting w
    JOIN lanes ON lanes.kind = w.kind
    LEFT JOIN busy ON busy.kind = w.kind AND busy.account_id = w.account_id
    CROSS JOIN LATERAL (
      SELECT j.id, j.run_at
      FROM public.background_jobs j
      WHERE j.kind = w.kind AND j.account_id = w.account_id
        AND (
          (j.status = 'running' AND j.lease_until <= now())
          OR (j.status = 'pending' AND j.run_at <= now() AND (
            j.order_key IS NULL OR NOT EXISTS (
              SELECT 1 FROM public.background_jobs o
              WHERE o.account_id = j.account_id AND o.kind = j.kind AND o.order_key = j.order_key
                AND o.status IN ('pending', 'running')
                AND (o.id < j.id OR o.status = 'running') AND o.id <> j.id
            )
          ))
        )
      ORDER BY j.id
      LIMIT 1
    ) AS head
    WHERE coalesce(busy.n, 0) < lanes.per_account
      AND coalesce((SELECT sum(b.n) FROM busy b WHERE b.kind = w.kind), 0) < lanes.total
    ORDER BY coalesce(busy.n, 0), head.run_at, head.id
    LIMIT 1;

    IF v_id IS NULL THEN RETURN; END IF;

    -- Quien tenía la reserva vencida puede haber terminado justo ahora.
    RETURN QUERY
      UPDATE public.background_jobs j
        SET status = 'running', attempts = j.attempts + 1, lease_token = gen_random_uuid(),
            lease_until = now() + make_interval(secs => p_lease_seconds),
            started_at = coalesce(j.started_at, now())
        WHERE j.id = (
          SELECT c.id FROM public.background_jobs c
          WHERE c.id = v_id AND (c.status = 'pending' OR (c.status = 'running' AND c.lease_until <= now()))
          FOR UPDATE SKIP LOCKED
        )
        RETURNING j.id, j.account_id, j.kind, j.payload, j.attempts, j.lease_token, j.created_at, j.started_at;
    IF FOUND THEN RETURN; END IF;
    PERFORM pg_catalog.pg_sleep(0.01);
  END LOOP;
END;
$$;

-- Devuelve false si la reserva ya es de otro.
CREATE OR REPLACE FUNCTION public.extend_background_job(p_id bigint, p_token uuid, p_lease_seconds double precision DEFAULT 90)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  UPDATE public.background_jobs
    SET lease_until = now() + make_interval(secs => p_lease_seconds)
    WHERE id = p_id AND lease_token = p_token AND status = 'running';
  RETURN FOUND;
END;
$$;

-- `p_outcome`: done, retry (vuelve a intentarse dentro de `p_retry_seconds`) o
-- failed. Devuelve false si la reserva ya es de otro.
CREATE OR REPLACE FUNCTION public.finish_background_job(
  p_id bigint, p_token uuid, p_outcome text,
  p_retry_seconds double precision DEFAULT 0, p_error text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('done', 'retry', 'failed') THEN
    RAISE EXCEPTION 'Unknown job outcome' USING ERRCODE = '22023';
  END IF;
  UPDATE public.background_jobs
    SET status = CASE p_outcome WHEN 'retry' THEN 'pending' ELSE p_outcome END,
        run_at = CASE p_outcome WHEN 'retry' THEN now() + make_interval(secs => p_retry_seconds) ELSE run_at END,
        payload = CASE p_outcome WHEN 'done' THEN '{}'::jsonb ELSE payload END,
        last_error = CASE p_outcome WHEN 'done' THEN NULL ELSE left(p_error, 500) END,
        finished_at = CASE p_outcome WHEN 'retry' THEN NULL ELSE now() END,
        lease_token = NULL, lease_until = NULL
    WHERE id = p_id AND lease_token = p_token AND status = 'running';
  RETURN FOUND;
END;
$$;

-- ------------------------------------------------------------
-- 4. Mensaje entrante con su trabajo
-- ------------------------------------------------------------

-- `record_inbound_message` (075) y, en la misma transacción, el trabajo de
-- atenderlo: no puede quedar un mensaje guardado que nadie vaya a atender.
CREATE OR REPLACE FUNCTION public.record_inbound_message_job(
  p_account uuid,
  p_conversation uuid,
  p_wamid text,
  p_at timestamptz,
  p_content_type text,
  p_content_text text,
  p_preview text,
  p_media_url text,
  p_reply_to uuid,
  p_interactive_reply_id text,
  p_kind text,
  p_turn jsonb
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_first boolean;
BEGIN
  v_first := public.record_inbound_message(p_account, p_conversation, p_wamid, p_at, p_content_type,
    p_content_text, p_preview, p_media_url, p_reply_to, p_interactive_reply_id);
  INSERT INTO public.background_jobs (account_id, kind, payload, order_key, dedupe_key)
    VALUES (p_account, p_kind, p_turn || jsonb_build_object('isFirstInboundMessage', v_first),
      p_conversation::text, p_wamid)
    ON CONFLICT (account_id, kind, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  RETURN v_first;
END;
$$;

-- ------------------------------------------------------------
-- 5. Webhooks salientes
-- ------------------------------------------------------------

ALTER TABLE public.webhook_endpoints
  ADD COLUMN IF NOT EXISTS failing_since timestamptz,
  ADD COLUMN IF NOT EXISTS warned_at timestamptz;

COMMENT ON COLUMN public.webhook_endpoints.failing_since IS
  'Primer fallo de la racha actual. Solo vale si failure_count > 0 (078).';

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'deal_assigned', 'task_due', 'ai_handoff', 'missed_call', 'webhook_failing'));

-- Anota una entrega. Avisa a los administradores cuando la racha de fallos
-- dura `p_warn_after` y desactiva el destino cuando además suma
-- `p_max_failures` fallos y dura `p_disable_after`. Devuelve ok, failing,
-- warned o disabled; NULL si el destino ya no existe.
CREATE OR REPLACE FUNCTION public.record_webhook_result(
  p_account uuid,
  p_endpoint uuid,
  p_ok boolean,
  p_max_failures integer DEFAULT 15,
  p_warn_after interval DEFAULT '15 minutes',
  p_disable_after interval DEFAULT '24 hours'
) RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  e public.webhook_endpoints%ROWTYPE;
  v_since timestamptz;
  v_warned timestamptz;
  v_result text := 'failing';
  v_host text;
BEGIN
  SELECT * INTO e FROM public.webhook_endpoints
    WHERE id = p_endpoint AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF p_ok THEN
    UPDATE public.webhook_endpoints
      SET failure_count = 0, failing_since = NULL, warned_at = NULL, last_delivery_at = now()
      WHERE id = e.id;
    RETURN 'ok';
  END IF;

  -- Reactivarlo pone el contador a cero: empieza otra racha.
  IF e.failure_count > 0 THEN
    v_since := coalesce(e.failing_since, now());
    v_warned := e.warned_at;
  ELSE
    v_since := now();
  END IF;

  IF e.is_active AND e.failure_count + 1 >= p_max_failures AND v_since <= now() - p_disable_after
     AND v_warned IS NOT NULL THEN
    v_result := 'disabled';
  ELSIF e.is_active AND v_warned IS NULL AND v_since <= now() - p_warn_after THEN
    v_result := 'warned';
    v_warned := now();
  END IF;

  UPDATE public.webhook_endpoints
    SET failure_count = e.failure_count + 1, failing_since = v_since, warned_at = v_warned,
        is_active = e.is_active AND v_result <> 'disabled'
    WHERE id = e.id;

  IF v_result IN ('warned', 'disabled') THEN
    v_host := coalesce(substring(e.url FROM '^https?://(?:[^/@]*@)?([^/:?#]+)'), 'tu servidor');
    INSERT INTO public.notifications (account_id, user_id, type, title, body)
    SELECT p_account, p.user_id, 'webhook_failing',
      CASE v_result WHEN 'disabled' THEN 'Webhook desactivado' ELSE 'Un webhook no responde' END,
      CASE v_result
        WHEN 'disabled' THEN v_host || ' lleva más de un día sin recibir eventos. Revisa la integración y vuelve a activarlo desde la API.'
        ELSE v_host || ' no está recibiendo los eventos. Los seguimos reintentando; si continúa un día así, se desactivará.'
      END
    FROM public.profiles p
    WHERE p.account_id = p_account AND p.account_role::text IN ('owner', 'admin');
  END IF;
  RETURN v_result;
END;
$$;

-- ------------------------------------------------------------
-- 6. Solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.enqueue_background_jobs(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_background_job(jsonb, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.extend_background_job(bigint, uuid, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_background_job(bigint, uuid, text, double precision, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_inbound_message_job(uuid, uuid, text, timestamptz, text, text, text, text, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_webhook_result(uuid, uuid, boolean, integer, interval, interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_background_jobs(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_background_job(jsonb, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.extend_background_job(bigint, uuid, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_background_job(bigint, uuid, text, double precision, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_inbound_message_job(uuid, uuid, text, timestamptz, text, text, text, text, uuid, text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_webhook_result(uuid, uuid, boolean, integer, interval, interval) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('078', 'supabase/migrations/078_background_jobs.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  079_server_campaigns.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 079_server_campaigns
--
--   1. Una plantilla por empresa, nombre e idioma (antes, por autor).
--   2. Campañas que envía el servidor: cada destinatario se reserva antes de
--      llamar a Meta, y se pueden pausar, reanudar y cancelar.
--   3. `broadcast_opt_outs`: quién no quiere campañas. Se comprueba al enviar.
--   4. `send_requests`: una petición repetida con la misma clave devuelve el
--      mismo resultado.
--
-- Se aplica ANTES de desplegar. La aplicación anterior sigue funcionando: sus
-- campañas nacen con `delivery_mode = ’browser’` y el servidor no las toca.
-- Necesita la 078. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Plantillas
-- ------------------------------------------------------------

-- De cada grupo queda la que Meta conoce y tiene aprobada; si hay varias, la
-- más reciente. Sin idioma cuenta como en_US.
DELETE FROM public.message_templates t
USING (
  SELECT id, row_number() OVER (
    PARTITION BY account_id, name, coalesce(language, 'en_US')
    ORDER BY (meta_template_id IS NOT NULL AND meta_template_id NOT LIKE 'dry-run-%') DESC,
      (status = 'APPROVED') DESC, updated_at DESC NULLS LAST, id
  ) AS position
  FROM public.message_templates
) ranked
WHERE ranked.id = t.id AND ranked.position > 1;

-- El índice por autor abarca todas sus empresas: si ya tiene la misma en_US en
-- otra, esta se queda como estaba.
UPDATE public.message_templates t SET language = 'en_US'
WHERE t.language IS NULL AND NOT EXISTS (
  SELECT FROM public.message_templates o
  WHERE o.user_id = t.user_id AND o.name = t.name AND o.id <> t.id
    AND (o.language = 'en_US' OR (o.language IS NULL AND o.id < t.id))
);

-- El índice por autor se conserva: la aplicación anterior guarda con él.
CREATE UNIQUE INDEX IF NOT EXISTS message_templates_account_name_language_key
  ON public.message_templates (account_id, name, language);

-- ------------------------------------------------------------
-- 2. Campañas
-- ------------------------------------------------------------

ALTER TABLE public.broadcasts
  ADD COLUMN IF NOT EXISTS delivery_mode text NOT NULL DEFAULT 'browser',
  ADD COLUMN IF NOT EXISTS header_media_url text,
  ADD COLUMN IF NOT EXISTS pause_reason text;
ALTER TABLE public.broadcasts DROP CONSTRAINT IF EXISTS broadcasts_delivery_mode_check;
ALTER TABLE public.broadcasts ADD CONSTRAINT broadcasts_delivery_mode_check
  CHECK (delivery_mode IN ('browser', 'server'));
ALTER TABLE public.broadcasts DROP CONSTRAINT IF EXISTS broadcasts_status_check;
ALTER TABLE public.broadcasts ADD CONSTRAINT broadcasts_status_check
  CHECK (status IN ('draft', 'scheduled', 'sending', 'paused', 'sent', 'failed', 'cancelled'));

ALTER TABLE public.broadcast_recipients
  ADD COLUMN IF NOT EXISTS send_params jsonb,
  ADD COLUMN IF NOT EXISTS attempted_at timestamptz,
  ADD COLUMN IF NOT EXISTS outcome_code text;
ALTER TABLE public.broadcast_recipients DROP CONSTRAINT IF EXISTS broadcast_recipients_status_check;
ALTER TABLE public.broadcast_recipients ADD CONSTRAINT broadcast_recipients_status_check
  CHECK (status IN ('pending', 'sending', 'sent', 'delivered', 'read', 'replied', 'failed', 'unconfirmed', 'skipped'));

COMMENT ON COLUMN public.broadcast_recipients.status IS
  'sending: reservado, Meta puede haberlo recibido ya. unconfirmed: no se sabe si llegó; no se reenvía solo. skipped: no se le envió a propósito.';
COMMENT ON COLUMN public.broadcast_recipients.send_params IS
  'Valores de la plantilla para esta persona. Se borran al enviarse.';

CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_pending
  ON public.broadcast_recipients (broadcast_id, id) WHERE status = 'pending';

-- ------------------------------------------------------------
-- 3. Bajas
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.broadcast_opt_outs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  phone_normalized text CHECK (phone_normalized <> ''),
  source text NOT NULL CHECK (source IN ('keyword', 'manual')),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  revoked_at timestamptz
);
COMMENT ON TABLE public.broadcast_opt_outs IS
  'Quién no quiere campañas. Vale también por teléfono, para que la baja sobreviva a fusionar o volver a importar el contacto. Volver a admitirlas cierra la fila, no la borra.';

CREATE UNIQUE INDEX IF NOT EXISTS broadcast_opt_outs_phone
  ON public.broadcast_opt_outs (account_id, phone_normalized) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS broadcast_opt_outs_contact
  ON public.broadcast_opt_outs (account_id, contact_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.broadcast_settings (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  opt_out_keywords text[] CHECK (cardinality(opt_out_keywords) <= 30),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN public.broadcast_settings.opt_out_keywords IS
  'Mensajes que dan de baja de las campañas. NULL: los de la aplicación. Vacío: ninguno.';

ALTER TABLE public.broadcast_opt_outs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.broadcast_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.broadcast_opt_outs, public.broadcast_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.broadcast_opt_outs, public.broadcast_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.broadcast_opt_outs, public.broadcast_settings TO service_role;

DROP POLICY IF EXISTS broadcast_opt_outs_select ON public.broadcast_opt_outs;
CREATE POLICY broadcast_opt_outs_select ON public.broadcast_opt_outs FOR SELECT TO authenticated
  USING (account_id = (SELECT public.permitted_account('contacts.read')));
DROP POLICY IF EXISTS broadcast_settings_select ON public.broadcast_settings;
CREATE POLICY broadcast_settings_select ON public.broadcast_settings FOR SELECT TO authenticated
  USING (public.is_account_member(account_id));

-- Contactos de baja que puede ver quien pregunta (decide RLS).
CREATE OR REPLACE FUNCTION public.broadcast_opted_out_contacts()
RETURNS TABLE (id uuid)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT c.id FROM public.broadcast_opt_outs o
    JOIN public.contacts c ON c.id = o.contact_id AND c.account_id = o.account_id
    WHERE o.revoked_at IS NULL
  UNION
  SELECT c.id FROM public.broadcast_opt_outs o
    JOIN public.contacts c ON c.account_id = o.account_id AND c.phone_normalized = o.phone_normalized
    WHERE o.revoked_at IS NULL;
$$;

-- Devuelve true si cambió algo.
CREATE OR REPLACE FUNCTION public.set_broadcast_opt_out(
  p_account uuid, p_contact uuid, p_opted_out boolean, p_source text, p_user uuid DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_phone text;
BEGIN
  SELECT nullif(phone_normalized, '') INTO v_phone
    FROM public.contacts WHERE id = p_contact AND account_id = p_account;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Contact not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_opted_out THEN
    INSERT INTO public.broadcast_opt_outs (account_id, contact_id, phone_normalized, source, created_by)
      VALUES (p_account, p_contact, v_phone, p_source, p_user)
      ON CONFLICT DO NOTHING;
  ELSE
    UPDATE public.broadcast_opt_outs SET revoked_at = now(), revoked_by = p_user
      WHERE account_id = p_account AND revoked_at IS NULL
        AND (contact_id = p_contact OR phone_normalized = v_phone);
  END IF;
  RETURN FOUND;
END;
$$;

-- ------------------------------------------------------------
-- 4. Envío de una campaña
-- ------------------------------------------------------------

-- Deja un trabajo en espera si la campaña está en marcha y no tiene ninguno.
CREATE OR REPLACE FUNCTION public.queue_broadcast(p_account uuid, p_broadcast uuid, p_delay_seconds double precision DEFAULT 0)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM public.broadcasts
    WHERE id = p_broadcast AND account_id = p_account AND delivery_mode = 'server' AND status = 'sending'
    FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.background_jobs
    WHERE account_id = p_account AND kind = 'campaign.send' AND order_key = p_broadcast::text AND status = 'pending'
  ) THEN
    PERFORM public.enqueue_background_jobs(jsonb_build_array(jsonb_build_object(
      'account_id', p_account, 'kind', 'campaign.send', 'order_key', p_broadcast,
      'payload', jsonb_build_object('broadcastId', p_broadcast),
      'run_at', now() + make_interval(secs => p_delay_seconds))));
  END IF;
  RETURN true;
END;
$$;

-- Empieza o reanuda. Devuelve false si la campaña no estaba en pausa o si su
-- lista de destinatarios quedó a medias.
CREATE OR REPLACE FUNCTION public.start_broadcast(p_account uuid, p_broadcast uuid)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  UPDATE public.broadcasts SET status = 'sending', pause_reason = NULL
    WHERE id = p_broadcast AND account_id = p_account AND delivery_mode = 'server' AND status = 'paused'
      AND total_recipients = (SELECT count(*) FROM public.broadcast_recipients r WHERE r.broadcast_id = p_broadcast);
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN public.queue_broadcast(p_account, p_broadcast);
END;
$$;

-- Reserva a la siguiente persona. `state`: send (hay que enviarle), done (no
-- queda nadie y la campaña se cerró) o stopped (en pausa, cancelada o borrada).
CREATE OR REPLACE FUNCTION public.claim_broadcast_recipient(p_account uuid, p_broadcast uuid)
RETURNS TABLE (state text, recipient_id uuid, phone text, send_params jsonb)
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_next record;
  v_code text;
BEGIN
  -- Con la fila de la campaña bloqueada, una pausa vale desde el siguiente envío.
  PERFORM 1 FROM public.broadcasts b
    WHERE b.id = p_broadcast AND b.account_id = p_account AND b.delivery_mode = 'server' AND b.status = 'sending'
    FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'stopped', NULL::uuid, NULL::text, NULL::jsonb;
    RETURN;
  END IF;

  LOOP
    SELECT r.id, r.contact_id, r.send_params, c.phone_normalized AS contact_phone,
        coalesce(nullif(regexp_replace(r.send_params->>'to', '\D', '', 'g'), ''), nullif(c.phone_normalized, '')) AS phone
      INTO v_next
      FROM public.broadcast_recipients r
      LEFT JOIN public.contacts c ON c.id = r.contact_id AND c.account_id = p_account
      WHERE r.broadcast_id = p_broadcast AND r.status = 'pending'
      ORDER BY r.id LIMIT 1
      FOR NO KEY UPDATE OF r;
    EXIT WHEN NOT FOUND;

    v_code := CASE
      WHEN v_next.contact_phone IS NULL THEN 'contact_deleted'
      WHEN v_next.phone IS NULL THEN 'no_phone'
      WHEN EXISTS (
        SELECT 1 FROM public.broadcast_opt_outs o
        WHERE o.account_id = p_account AND o.revoked_at IS NULL
          AND (o.contact_id = v_next.contact_id OR o.phone_normalized IN (v_next.contact_phone, v_next.phone))
      ) THEN 'opted_out'
    END;
    IF v_code IS NULL THEN
      UPDATE public.broadcast_recipients r SET status = 'sending', attempted_at = now() WHERE r.id = v_next.id;
      RETURN QUERY SELECT 'send', v_next.id, v_next.phone, v_next.send_params;
      RETURN;
    END IF;
    UPDATE public.broadcast_recipients r
      SET status = CASE v_code WHEN 'no_phone' THEN 'failed' ELSE 'skipped' END,
          outcome_code = v_code, send_params = NULL
      WHERE r.id = v_next.id;
  END LOOP;

  UPDATE public.broadcasts b SET status = CASE
      WHEN NOT EXISTS (
        SELECT 1 FROM public.broadcast_recipients r
        WHERE r.broadcast_id = p_broadcast AND r.status NOT IN ('failed', 'skipped')
      ) AND EXISTS (
        SELECT 1 FROM public.broadcast_recipients r WHERE r.broadcast_id = p_broadcast AND r.status = 'failed'
      ) THEN 'failed' ELSE 'sent' END
    WHERE b.id = p_broadcast;
  RETURN QUERY SELECT 'done', NULL::uuid, NULL::text, NULL::jsonb;
END;
$$;

-- Detiene para siempre. Vale también para las que dejó a medias un navegador.
CREATE OR REPLACE FUNCTION public.cancel_broadcast(p_account uuid, p_broadcast uuid)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  UPDATE public.broadcasts SET status = 'cancelled', pause_reason = NULL
    WHERE id = p_broadcast AND account_id = p_account AND status IN ('sending', 'paused');
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.broadcast_recipients SET status = 'skipped', outcome_code = 'cancelled', send_params = NULL
    WHERE broadcast_id = p_broadcast AND status = 'pending';
  RETURN true;
END;
$$;

-- ------------------------------------------------------------
-- 5. Peticiones de envío
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.send_requests (
  -- El mensaje o la campaña que resulta lleva este mismo identificador.
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (char_length(scope) BETWEEN 1 AND 40),
  idempotency_key text CHECK (char_length(idempotency_key) BETWEEN 1 AND 255),
  request_hash text,
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'done', 'unconfirmed')),
  whatsapp_message_id text,
  response_status integer,
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
COMMENT ON TABLE public.send_requests IS
  'Se escribe antes de llamar a Meta. Con clave, repetir la petición devuelve la misma respuesta. Sin contenido del mensaje.';
CREATE UNIQUE INDEX IF NOT EXISTS send_requests_key
  ON public.send_requests (account_id, scope, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS send_requests_created ON public.send_requests (created_at);

ALTER TABLE public.send_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.send_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.send_requests TO service_role;

-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.broadcast_opted_out_contacts() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.broadcast_opted_out_contacts() TO authenticated;
REVOKE ALL ON FUNCTION public.set_broadcast_opt_out(uuid, uuid, boolean, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.queue_broadcast(uuid, uuid, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.start_broadcast(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_broadcast_recipient(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_broadcast(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_broadcast_opt_out(uuid, uuid, boolean, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.queue_broadcast(uuid, uuid, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.start_broadcast(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_broadcast_recipient(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_broadcast(uuid, uuid) TO service_role;

INSERT INTO public.schema_release (version, bundle)
VALUES ('079', 'supabase/migrations/079_server_campaigns.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  080_engine_integrity.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 080_engine_integrity
--
-- Automatizaciones y flujos:
--
--   1. `accounts.timezone`: zona horaria de la empresa, America/Lima por
--      defecto. La usan las condiciones por hora.
--   2. Esperas: una por contacto y paso, con reserva que caduca y el paso en
--      curso anotado, para retomarlas sin repetir lo que ya salió.
--   3. El historial de una automatización empieza en `running`.
--   4. `automations.updated_by`: quién guardó los pasos por última vez.
--   5. Flujos: un solo mensaje del cliente mueve la ejecución a la vez, y el
--      guardado sustituye los nodos en una transacción.
--   6. Al borrar un contacto se cancelan sus esperas y se vacía lo que
--      escribió en los flujos.
--
-- Se aplica ANTES de desplegar. La aplicación anterior sigue funcionando:
-- solo hay columnas con valor por defecto, estados nuevos que no escribe y
-- funciones que no usa. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Zona horaria de la empresa
-- ------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'accounts' AND column_name = 'timezone'
  ) THEN
    ALTER TABLE public.accounts ADD COLUMN timezone text NOT NULL DEFAULT 'America/Lima';
    -- Quien ya eligió una zona para sus resúmenes o sus llamadas la conserva.
    -- ’UTC’ es el valor de fábrica de ambos ajustes, no una elección.
    UPDATE public.accounts a SET timezone = chosen.zone
    FROM (
      SELECT DISTINCT ON (account_id) account_id, zone
      FROM (
        SELECT account_id, summary_time_zone AS zone, 1 AS priority FROM public.ai_configs
        UNION ALL
        SELECT account_id, timezone, 2 FROM public.call_workspace_settings
      ) configured
      WHERE zone <> 'UTC' AND EXISTS (SELECT FROM pg_catalog.pg_timezone_names WHERE name = configured.zone)
      ORDER BY account_id, priority
    ) chosen
    WHERE chosen.account_id = a.id AND chosen.zone <> a.timezone;
  END IF;
END $$;

COMMENT ON COLUMN public.accounts.timezone IS
  'Zona IANA de la empresa (080). Solo la cambia el servidor.';

CREATE OR REPLACE FUNCTION public.check_account_timezone()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_timezone_names WHERE name = NEW.timezone) THEN
    RAISE EXCEPTION 'Invalid account time zone: %', NEW.timezone USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_account_timezone() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS check_account_timezone ON public.accounts;
CREATE TRIGGER check_account_timezone
  BEFORE UPDATE OF timezone ON public.accounts
  FOR EACH ROW WHEN (OLD.timezone IS DISTINCT FROM NEW.timezone)
  EXECUTE FUNCTION public.check_account_timezone();

-- ------------------------------------------------------------
-- 2. Esperas de las automatizaciones
-- ------------------------------------------------------------

ALTER TABLE public.automation_pending_executions
  ADD COLUMN IF NOT EXISTS resume_after_step_id uuid,
  ADD COLUMN IF NOT EXISTS stop_at_step_id uuid,
  ADD COLUMN IF NOT EXISTS running_step_id uuid,
  ADD COLUMN IF NOT EXISTS claim_token uuid,
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.automation_pending_executions.resume_after_step_id IS
  'Último paso terminado: se sigue por el siguiente. Sin clave ajena, porque guardar la automatización borra y vuelve a crear sus pasos. Nulo en las esperas anteriores a la 080.';
COMMENT ON COLUMN public.automation_pending_executions.stop_at_step_id IS
  'Condición de cuya rama no se sale, porque la aplicación anterior a la 080 ya siguió por debajo al aparcar la rama. Nulo: se sigue hasta el final.';
COMMENT ON COLUMN public.automation_pending_executions.running_step_id IS
  'Paso empezado y sin confirmar. Si la reserva caduca con él puesto, no se sabe si llegó al cliente.';

ALTER TABLE public.automation_pending_executions
  DROP CONSTRAINT IF EXISTS automation_pending_executions_status_check;
ALTER TABLE public.automation_pending_executions
  ADD CONSTRAINT automation_pending_executions_status_check
  CHECK (status IN ('pending', 'running', 'done', 'failed', 'cancelled'));

CREATE INDEX IF NOT EXISTS idx_automation_pending_contact
  ON public.automation_pending_executions (contact_id, automation_id) WHERE status IN ('pending', 'running');
CREATE INDEX IF NOT EXISTS idx_automation_pending_running
  ON public.automation_pending_executions (claimed_at) WHERE status = 'running';

-- Aparca una ejecución en un paso «esperar». Sustituye la espera anterior del
-- mismo contacto en el mismo paso, que queda `cancelled`.
DROP FUNCTION IF EXISTS public.schedule_automation_wait(uuid, uuid, uuid, uuid, jsonb, double precision);
CREATE OR REPLACE FUNCTION public.schedule_automation_wait(
  p_automation uuid, p_step uuid, p_contact uuid, p_log uuid,
  p_context jsonb, p_delay_seconds double precision, p_stop_at uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_step public.automation_steps;
  v_automation public.automations;
  v_replaced uuid[];
  v_id uuid;
BEGIN
  SELECT * INTO STRICT v_automation FROM public.automations WHERE id = p_automation;
  SELECT * INTO STRICT v_step FROM public.automation_steps WHERE id = p_step AND automation_id = p_automation;

  IF p_contact IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(p_automation::text || p_step::text || p_contact::text, 80));
    WITH replaced AS (
      UPDATE public.automation_pending_executions
        SET status = 'cancelled', context = '{}'::jsonb
        WHERE automation_id = p_automation AND contact_id = p_contact
          AND resume_after_step_id = p_step AND status = 'pending'
        RETURNING log_id
    )
    SELECT array_agg(log_id) INTO v_replaced FROM replaced WHERE log_id IS NOT NULL;
    UPDATE public.automation_logs
      SET status = 'partial', error_message = 'replaced by a newer wait for the same contact'
      WHERE id = ANY (v_replaced) AND id IS DISTINCT FROM p_log;
  END IF;

  INSERT INTO public.automation_pending_executions (
    automation_id, account_id, user_id, contact_id, log_id,
    parent_step_id, branch, next_step_position, resume_after_step_id, stop_at_step_id, context, run_at, status
  ) VALUES (
    p_automation, v_automation.account_id, v_automation.user_id, p_contact, p_log,
    v_step.parent_step_id, v_step.branch, v_step.position + 1, p_step, p_stop_at, coalesce(p_context, '{}'::jsonb),
    now() + make_interval(secs => p_delay_seconds), 'pending'
  ) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- Toma la siguiente espera vencida, o una cuya reserva caducó. Devuelve la
-- fila como estaba antes de tomarla: `status = ’running’` significa que
-- alguien la dejó a medias.
CREATE OR REPLACE FUNCTION public.claim_automation_wait(p_token uuid, p_stale_seconds double precision DEFAULT 900)
RETURNS SETOF public.automation_pending_executions
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_row public.automation_pending_executions;
BEGIN
  LOOP
    SELECT * INTO v_row FROM public.automation_pending_executions p
      WHERE (p.status = 'pending' AND p.run_at <= now())
         OR (p.status = 'running' AND coalesce(p.claimed_at, p.run_at) < now() - make_interval(secs => p_stale_seconds))
      ORDER BY p.run_at
      LIMIT 1
      FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN; END IF;

    -- Dos fichas unidas pueden traer cada una su espera: vale la más nueva.
    IF v_row.status = 'pending' AND EXISTS (
      SELECT FROM public.automation_pending_executions newer
      WHERE newer.contact_id = v_row.contact_id AND newer.automation_id = v_row.automation_id
        AND newer.resume_after_step_id = v_row.resume_after_step_id
        AND newer.status = 'pending' AND (newer.created_at, newer.id) > (v_row.created_at, v_row.id)
    ) THEN
      UPDATE public.automation_pending_executions
        SET status = 'cancelled', context = '{}'::jsonb WHERE id = v_row.id;
      UPDATE public.automation_logs
        SET status = 'partial', error_message = 'replaced by a newer wait for the same contact'
        WHERE id = v_row.log_id;
      CONTINUE;
    END IF;

    UPDATE public.automation_pending_executions
      SET status = 'running', claim_token = p_token, claimed_at = now(), attempts = attempts + 1
      WHERE id = v_row.id;
    RETURN NEXT v_row;
    RETURN;
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 3 y 4. Historial y quién guardó
-- ------------------------------------------------------------

ALTER TABLE public.automation_logs DROP CONSTRAINT IF EXISTS automation_logs_status_check;
ALTER TABLE public.automation_logs ADD CONSTRAINT automation_logs_status_check
  CHECK (status IN ('running', 'success', 'partial', 'failed'));
CREATE INDEX IF NOT EXISTS idx_automation_logs_running
  ON public.automation_logs (created_at) WHERE status = 'running';

-- Un mensaje entrante puede atenderse dos veces si el proceso muere a medias:
-- cada automatización lo toma una sola vez.
ALTER TABLE public.automation_logs ADD COLUMN IF NOT EXISTS source_id text;
COMMENT ON COLUMN public.automation_logs.source_id IS
  'Qué la disparó, p. ej. el id del mensaje entrante. Nulo: sin control de repetición.';
CREATE UNIQUE INDEX IF NOT EXISTS automation_logs_one_per_source
  ON public.automation_logs (automation_id, source_id) WHERE source_id IS NOT NULL;

ALTER TABLE public.automations
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.automations.updated_by IS
  'Quién guardó los pasos por última vez; sus permisos son los que se comprueban. Nulo: quien la creó.';

-- ------------------------------------------------------------
-- 5. Flujos
-- ------------------------------------------------------------

ALTER TABLE public.flow_runs
  ADD COLUMN IF NOT EXISTS lease_token uuid,
  ADD COLUMN IF NOT EXISTS lease_until timestamptz;
COMMENT ON COLUMN public.flow_runs.lease_token IS
  'Quien atiende un mensaje del cliente reserva la ejecución; el siguiente espera a que termine.';

-- Reserva la ejecución si nadie la tiene. Devuelve la fila ya reservada.
CREATE OR REPLACE FUNCTION public.claim_flow_run(p_run uuid, p_token uuid, p_lease_seconds double precision DEFAULT 60)
RETURNS SETOF public.flow_runs
LANGUAGE sql
SET search_path = ''
AS $$
  UPDATE public.flow_runs
    SET lease_token = p_token, lease_until = now() + make_interval(secs => p_lease_seconds)
    WHERE id = p_run AND status = 'active' AND (lease_until IS NULL OR lease_until < now())
    RETURNING *;
$$;

-- Deja escrito a qué nodo se pasa, antes de que el nodo haga nada. Devuelve
-- false si la reserva ya es de otro o la ejecución terminó.
CREATE OR REPLACE FUNCTION public.enter_flow_node(
  p_run uuid, p_token uuid, p_node text, p_lease_seconds double precision DEFAULT 60
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  UPDATE public.flow_runs
    SET current_node_key = p_node, last_advanced_at = clock_timestamp(),
        lease_until = now() + make_interval(secs => p_lease_seconds)
    WHERE id = p_run AND lease_token = p_token AND status = 'active';
  RETURN FOUND;
END;
$$;

-- Cierra las ejecuciones sin respuesta pasado el plazo de su flujo (24 h si no
-- dice otro). Sin argumentos, todas; con contacto, solo las suyas.
CREATE OR REPLACE FUNCTION public.expire_flow_runs(p_account uuid DEFAULT NULL, p_contact uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  WITH due AS (
    SELECT r.id, limits.hours, extract(epoch FROM now() - r.last_advanced_at) / 3600 AS age
    FROM public.flow_runs r
    JOIN public.flows f ON f.id = r.flow_id
    CROSS JOIN LATERAL (
      SELECT CASE WHEN jsonb_typeof(f.fallback_policy -> 'on_timeout_hours') = 'number'
                   AND (f.fallback_policy ->> 'on_timeout_hours')::double precision > 0
        THEN (f.fallback_policy ->> 'on_timeout_hours')::double precision ELSE 24 END AS hours
    ) limits
    WHERE r.status = 'active'
      AND (p_account IS NULL OR r.account_id = p_account)
      AND (p_contact IS NULL OR r.contact_id = p_contact)
      AND extract(epoch FROM now() - r.last_advanced_at) / 3600 >= limits.hours
      AND (r.lease_until IS NULL OR r.lease_until < now())
    FOR UPDATE OF r SKIP LOCKED
  ), closed AS (
    UPDATE public.flow_runs r
      SET status = 'timed_out', ended_at = now(), end_reason = 'stale_sweep', lease_token = NULL, lease_until = NULL
      FROM due WHERE r.id = due.id
      RETURNING r.id, due.hours, due.age
  )
  INSERT INTO public.flow_run_events (flow_run_id, event_type, payload)
    SELECT id, 'timeout', jsonb_build_object('age_hours', round(age::numeric, 1), 'policy_hours', hours) FROM closed;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- Guarda un flujo y, si vienen, sustituye sus nodos: todo o nada.
-- Devuelve saved, not_found, o changed si el flujo cambió de estado desde que
-- se validó.
CREATE OR REPLACE FUNCTION public.save_flow(
  p_flow uuid, p_account uuid, p_expected_status text, p_patch jsonb, p_nodes jsonb DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_flow public.flows;
BEGIN
  SELECT * INTO v_flow FROM public.flows WHERE id = p_flow AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v_flow.status <> p_expected_status THEN RETURN 'changed'; END IF;

  UPDATE public.flows SET
    name = CASE WHEN p_patch ? 'name' THEN p_patch ->> 'name' ELSE name END,
    description = CASE WHEN p_patch ? 'description' THEN p_patch ->> 'description' ELSE description END,
    trigger_type = CASE WHEN p_patch ? 'trigger_type' THEN p_patch ->> 'trigger_type' ELSE trigger_type END,
    trigger_config = CASE WHEN p_patch ? 'trigger_config' THEN p_patch -> 'trigger_config' ELSE trigger_config END,
    entry_node_id = CASE WHEN p_patch ? 'entry_node_id' THEN p_patch ->> 'entry_node_id' ELSE entry_node_id END,
    fallback_policy = CASE WHEN p_patch ? 'fallback_policy' THEN p_patch -> 'fallback_policy' ELSE fallback_policy END,
    updated_at = now()
  WHERE id = p_flow;

  IF p_nodes IS NOT NULL THEN
    DELETE FROM public.flow_nodes WHERE flow_id = p_flow;
    -- `created_at` conserva el orden en que el editor las envió.
    INSERT INTO public.flow_nodes (flow_id, node_key, node_type, config, position_x, position_y, created_at)
    SELECT p_flow, node.value ->> 'node_key', node.value ->> 'node_type', coalesce(node.value -> 'config', '{}'::jsonb),
           coalesce(round((node.value ->> 'position_x')::numeric)::integer, 0),
           coalesce(round((node.value ->> 'position_y')::numeric)::integer, 0),
           now() + make_interval(secs => node.ordinality / 1000000.0)
    FROM jsonb_array_elements(p_nodes) WITH ORDINALITY AS node(value, ordinality);
  END IF;
  RETURN 'saved';
END;
$$;

-- ------------------------------------------------------------
-- 6. Borrado de un contacto
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.clear_contact_engine_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.automation_pending_executions
    SET status = CASE WHEN status IN ('pending', 'running') THEN 'cancelled' ELSE status END,
        context = '{}'::jsonb
    WHERE contact_id = OLD.id;
  UPDATE public.flow_runs
    SET vars = '{}'::jsonb,
        ended_at = CASE WHEN status = 'active' THEN now() ELSE ended_at END,
        end_reason = CASE WHEN status = 'active' THEN 'contact_deleted' ELSE end_reason END,
        status = CASE WHEN status = 'active' THEN 'failed' ELSE status END
    WHERE contact_id = OLD.id;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.clear_contact_engine_state() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS clear_contact_engine_state ON public.contacts;
CREATE TRIGGER clear_contact_engine_state
  BEFORE DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.clear_contact_engine_state();

-- ------------------------------------------------------------
-- Permisos: solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.schedule_automation_wait(uuid, uuid, uuid, uuid, jsonb, double precision, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_automation_wait(uuid, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_flow_run(uuid, uuid, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enter_flow_node(uuid, uuid, text, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_flow_runs(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_flow(uuid, uuid, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.schedule_automation_wait(uuid, uuid, uuid, uuid, jsonb, double precision, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_automation_wait(uuid, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_flow_run(uuid, uuid, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.enter_flow_node(uuid, uuid, text, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_flow_runs(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_flow(uuid, uuid, text, jsonb, jsonb) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('080', 'supabase/migrations/080_engine_integrity.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  081_operations.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 081_operations
--
-- Lo que hace falta para operar la instalación sin mirar dentro del servidor:
--
--   1. cron_heartbeats    cuándo corrió cada tarea y cómo terminó.
--   2. audit_log          quién cambió roles, accesos y credenciales.
--   3. purge_technical_records  plazos de registros y contextos técnicos.
--   4. operations_snapshot      una lectura para la salud y las alertas.
--
-- Solo añade objetos. La aplicación desplegada antes sigue igual: las filas
-- de auditoría que cause no llevan autor cuando escribe con la clave de
-- servicio. Idempotente.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Latidos (OBS-004)
-- ------------------------------------------------------------

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.cron_heartbeats (
  name text PRIMARY KEY CHECK (name ~ '^[a-z][a-z0-9-]{1,39}$'),
  last_run_at timestamptz NOT NULL,
  last_ok_at timestamptz,
  consecutive_failures integer NOT NULL DEFAULT 0,
  processed integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  duration_ms integer NOT NULL DEFAULT 0,
  oldest_pending_at timestamptz
);
COMMENT ON TABLE public.cron_heartbeats IS
  'Ultima ejecucion de cada tarea programada. Una fila por tarea; el historial esta en los registros del servidor.';

ALTER TABLE public.cron_heartbeats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cron_heartbeats FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.cron_heartbeats TO service_role;

CREATE OR REPLACE FUNCTION public.record_cron_run(
  p_name text, p_ok boolean, p_processed integer, p_failed integer,
  p_duration_ms integer, p_oldest_pending_at timestamptz DEFAULT NULL
) RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.cron_heartbeats AS h
    (name, last_run_at, last_ok_at, consecutive_failures, processed, failed, duration_ms, oldest_pending_at)
  VALUES (p_name, now(), CASE WHEN p_ok THEN now() END, CASE WHEN p_ok THEN 0 ELSE 1 END,
    p_processed, p_failed, p_duration_ms, p_oldest_pending_at)
  ON CONFLICT (name) DO UPDATE SET
    last_run_at = excluded.last_run_at,
    last_ok_at = coalesce(excluded.last_ok_at, h.last_ok_at),
    consecutive_failures = CASE WHEN p_ok THEN 0 ELSE h.consecutive_failures + 1 END,
    processed = excluded.processed,
    failed = excluded.failed,
    duration_ms = excluded.duration_ms,
    oldest_pending_at = excluded.oldest_pending_at;
$$;
REVOKE ALL ON FUNCTION public.record_cron_run(text, boolean, integer, integer, integer, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_cron_run(text, boolean, integer, integer, integer, timestamptz)
  TO service_role;

-- ------------------------------------------------------------
-- 2. Auditoría (OBS-006)
--
-- La escriben los disparadores, en la misma transacción que el cambio: no
-- depende de que cada ruta se acuerde. Guarda nombres de columnas sensibles,
-- nunca su valor. Nadie puede modificarla por la API.
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.audit_log (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  -- Sin clave foránea: el autor debe seguir constando si se borra su usuario.
  actor_user_id uuid,
  actor_name text,
  action text NOT NULL CHECK (action ~ '^[a-z_]+\.[a-z_]+$'),
  target_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN public.audit_log.actor_user_id IS
  'NULL: un proceso del sistema, o SQL ejecutado a mano.';
CREATE INDEX IF NOT EXISTS audit_log_account_created ON public.audit_log (account_id, created_at DESC);

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.audit_log FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.audit_log TO authenticated, service_role;
DROP POLICY IF EXISTS audit_log_select ON public.audit_log;
CREATE POLICY audit_log_select ON public.audit_log FOR SELECT TO authenticated
  USING (public.is_account_member(account_id, 'owner'));

-- Quién actúa. Con sesión, su usuario. Con la clave de servicio, el que el
-- servidor declara en `x-wacrm-actor` después de haber autorizado la petición;
-- esa cabecera no se mira en ningún otro caso.
CREATE OR REPLACE FUNCTION public.audit_actor() RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_declared text;
BEGIN
  IF auth.uid() IS NOT NULL THEN RETURN auth.uid(); END IF;
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RETURN NULL; END IF;
  v_declared := nullif(current_setting('request.headers', true), '')::json ->> 'x-wacrm-actor';
  IF v_declared ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN RETURN v_declared::uuid; END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_actor() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.write_audit(
  p_account uuid, p_action text, p_target text, p_details jsonb, p_actor uuid DEFAULT NULL
) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.audit_log (account_id, actor_user_id, actor_name, action, target_id, details)
  SELECT a.id, w.id, (SELECT coalesce(nullif(p.full_name, ''), p.email) FROM public.profiles p WHERE p.user_id = w.id),
    p_action, p_target, coalesce(p_details, '{}'::jsonb)
  -- Al borrar una empresa sus filas caen en cascada: ya no hay dónde anotar.
  FROM public.accounts a, (SELECT coalesce(p_actor, public.audit_actor()) AS id) w
  WHERE a.id = p_account;
$$;
REVOKE ALL ON FUNCTION public.write_audit(uuid, text, text, jsonb, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Para lo que no cambia ninguna fila, como una exportación.
CREATE OR REPLACE FUNCTION public.record_audit_event(
  p_account uuid, p_actor uuid, p_action text, p_details jsonb DEFAULT '{}'::jsonb
) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.write_audit(p_account, p_action, NULL, p_details, p_actor);
$$;
REVOKE ALL ON FUNCTION public.record_audit_event(uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_audit_event(uuid, uuid, text, jsonb) TO service_role;

-- audit_row(sujeto, columnas visibles, columnas secretas). De las secretas se
-- anota que cambiaron. Una actualización que no toca ninguna no deja fila.
CREATE OR REPLACE FUNCTION public.audit_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_old jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  v_new jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) ELSE '{}'::jsonb END;
  v_row jsonb := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  v_visible text[] := string_to_array(TG_ARGV[1], ',');
  v_secret text[] := string_to_array(TG_ARGV[2], ',');
  v_details jsonb := '{}'::jsonb;
  v_secrets text[];
BEGIN
  SELECT coalesce(jsonb_object_agg(c, CASE TG_OP
      WHEN 'UPDATE' THEN jsonb_build_object('from', v_old -> c, 'to', v_new -> c)
      ELSE v_row -> c END), '{}'::jsonb)
  INTO v_details
  FROM unnest(v_visible) c
  WHERE TG_OP <> 'UPDATE' OR v_old -> c IS DISTINCT FROM v_new -> c;

  SELECT array_agg(c ORDER BY c) INTO v_secrets
  FROM unnest(v_secret) c
  WHERE v_old ->> c IS DISTINCT FROM v_new ->> c;
  IF TG_OP = 'UPDATE' AND v_details = '{}'::jsonb AND v_secrets IS NULL THEN RETURN NULL; END IF;
  IF TG_OP <> 'DELETE' AND v_secrets IS NOT NULL THEN
    v_details := v_details || jsonb_build_object('secrets_changed', to_jsonb(v_secrets));
    -- El primer envío tras actualizar la aplicación vuelve a cifrar los valores
    -- antiguos: puede ser eso y no una credencial nueva.
    IF EXISTS (SELECT 1 FROM unnest(v_secrets) c WHERE v_old ->> c ~ '^[0-9a-f]+:[0-9a-f]+$') THEN
      v_details := v_details || '{"previous_cipher": "legacy"}'::jsonb;
    END IF;
  END IF;

  PERFORM public.write_audit((v_row ->> 'account_id')::uuid,
    TG_ARGV[0] || '.' || CASE TG_OP WHEN 'INSERT' THEN 'created' WHEN 'UPDATE' THEN 'updated' ELSE 'deleted' END,
    v_row ->> 'id', v_details);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_row() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.audit_membership() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.write_audit(OLD.account_id, 'member.deleted', OLD.user_id::text,
      jsonb_build_object('role', OLD.account_role));
  ELSIF NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    PERFORM public.write_audit(OLD.account_id, 'member.removed', OLD.user_id::text,
      jsonb_build_object('role', OLD.account_role));
    -- La empresa personal que recibe a quien sale no es un alta.
    IF NEW.account_role <> 'owner' THEN
      PERFORM public.write_audit(NEW.account_id, 'member.joined', NEW.user_id::text,
        jsonb_build_object('role', NEW.account_role));
    END IF;
  ELSIF NEW.account_role IS DISTINCT FROM OLD.account_role THEN
    PERFORM public.write_audit(NEW.account_id, 'member.role_changed', NEW.user_id::text,
      jsonb_build_object('from', OLD.account_role, 'to', NEW.account_role));
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_membership() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.audit_ownership() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.write_audit(NEW.id, 'account.ownership_transferred', NEW.owner_user_id::text,
    jsonb_build_object('from', OLD.owner_user_id, 'to', NEW.owner_user_id));
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_ownership() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER audit_membership AFTER UPDATE OF account_id, account_role OR DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.audit_membership();
CREATE OR REPLACE TRIGGER audit_ownership AFTER UPDATE OF owner_user_id ON public.accounts
  FOR EACH ROW WHEN (OLD.owner_user_id IS DISTINCT FROM NEW.owner_user_id) EXECUTE FUNCTION public.audit_ownership();
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE OR UPDATE OF allowed ON public.workspace_role_permissions
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('permission', 'role,permission,allowed', '');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE ON public.account_invitations
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('invitation', 'role,expires_at', '');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE OR UPDATE OF revoked_at, scopes, key_hash ON public.api_keys
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('api_key', 'name,key_prefix,scopes,revoked_at', 'key_hash');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE
  OR UPDATE OF phone_number_id, waba_id, access_token, meta_app_id, meta_app_secret_encrypted ON public.whatsapp_config
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('whatsapp', 'phone_number_id,waba_id,meta_app_id',
    'access_token,meta_app_secret_encrypted');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE
  OR UPDATE OF provider, model, is_active, auto_reply_enabled, api_key, embeddings_api_key ON public.ai_configs
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('ai_config', 'provider,model,is_active,auto_reply_enabled',
    'api_key,embeddings_api_key');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE OR UPDATE OF access_token_encrypted, external_id ON public.ad_accounts
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('ad_account', 'platform,external_id,name', 'access_token_encrypted');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE OR UPDATE OF url, secret, events ON public.webhook_endpoints
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('webhook', 'events', 'url,secret');
CREATE OR REPLACE TRIGGER audit_change AFTER DELETE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('conversation', 'contact_id', '');

-- ------------------------------------------------------------
-- 3. Plazos (PRIV-007, DB-004, D-4)
--
-- 90 días para registros y contextos técnicos. Los mensajes no se tocan. Un
-- lote por llamada: devuelve cuántas filas trató y el cron repite hasta que
-- sean menos que el lote.
-- ------------------------------------------------------------

-- Borrar un historial busca sus esperas: sin índice, recorre la tabla entera
-- por cada fila borrada.
CREATE INDEX IF NOT EXISTS idx_automation_pending_log
  ON public.automation_pending_executions (log_id);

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
-- 4. Estado de la instalación (OPS-005, OPS-007, OPS-008, AUTHZ-012)
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.operations_snapshot() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'now', now(),
    'schema', (SELECT coalesce(jsonb_agg(version ORDER BY version), '[]'::jsonb) FROM public.schema_release),
    'crons', (SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.name), '[]'::jsonb) FROM public.cron_heartbeats h),
    -- Misma pregunta que la fila «cierre de credenciales» de check-applied.sql.
    'compat_bridge_open',
      has_column_privilege('authenticated', 'public.ai_configs', 'api_key', 'SELECT')
      OR has_column_privilege('authenticated', 'public.ad_accounts', 'access_token_encrypted', 'SELECT')
      OR has_column_privilege('authenticated', 'public.call_sessions', 'offer_sdp', 'SELECT')
      OR EXISTS (SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname = 'public'
        AND tablename = 'whatsapp_config' AND policyname = 'whatsapp_config_select_compat'),
    'waits_due', (SELECT jsonb_build_object('count', count(*), 'oldest', min(run_at))
      FROM public.automation_pending_executions WHERE status = 'pending' AND run_at <= now()),
    'summaries_due', (SELECT jsonb_build_object('count', count(*), 'oldest', min(available_at))
      FROM public.ai_summary_jobs WHERE available_at <= now())
  );
$$;
REVOKE ALL ON FUNCTION public.operations_snapshot() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.operations_snapshot() TO service_role;

-- ------------------------------------------------------------
-- 5. Anuncios abandonados (COV-007): en empresas con varias cuentas, los
-- intentos se gastaron preguntando solo a una. Vuelven a empezar.
-- ------------------------------------------------------------

UPDATE public.ad_entities e SET attempts = 0, last_attempt_at = NULL
WHERE e.campaign_id IS NULL AND e.attempts > 0
  AND (SELECT count(*) FROM public.ad_accounts a WHERE a.account_id = e.account_id AND a.platform = 'meta') > 1;

INSERT INTO public.schema_release (version, bundle)
VALUES ('081', 'supabase/migrations/081_operations.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  082_policies_once_per_query.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 082_policies_once_per_query
--
-- Mismas reglas de acceso, preguntadas una vez por consulta (DB-001).
--
-- Las políticas llamaban a `is_account_member(account_id, …)` y a
-- `has_account_permission(account_id, …)` en cada fila. Ahora comparan la
-- empresa de la fila con `(SELECT member_account(…))` o
-- `(SELECT permitted_account(…))`, que Postgres calcula una sola vez y con lo
-- que además puede usar los índices por empresa. Equivale porque una persona
-- pertenece a una sola empresa: `profiles.user_id` es único.
--
--   1. Las `*_modify` (FOR ALL) pasan a crear, editar y borrar por separado.
--      Para leer sobraban: piden más rol que la política de lectura.
--   2. En las tablas hijas la comparación va dentro del EXISTS sobre su padre.
--   3. `auth.uid()` también va en un SELECT.
--   4. Guardar los pasos de una automatización los sustituye en una
--      transacción.
--
-- No cambian: las de Storage, que se preguntan por un objeto cada vez;
-- `account_invitations`, que depende del rol de cada invitación; y
-- `call_message_read`, que solo mira los mensajes de llamada.
--
-- CUÁNDO: DESPUÉS de desplegar, en un momento tranquilo. Necesita la 081 y
-- cierra un instante casi todas las tablas. No espera con ninguna cerrada: si
-- alguna está en uso las suelta todas y reintenta durante unos 10 s. Si no lo
-- consigue, falla sin cambiar nada; basta con repetir. Dura un par de
-- segundos. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

DO $$
DECLARE
  v_tables text := (
    SELECT string_agg(DISTINCT format('%I.%I', schemaname, tablename), ', ')
    FROM pg_catalog.pg_policies WHERE schemaname = 'public'
  );
BEGIN
  FOR attempt IN 1..50 LOOP
    BEGIN
      EXECUTE format('LOCK TABLE %s IN ACCESS EXCLUSIVE MODE NOWAIT', v_tables);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      PERFORM pg_catalog.pg_sleep(0.2);
    END;
  END LOOP;
  RAISE EXCEPTION '082: hay tablas en uso; no se ha cambiado nada'
    USING HINT = 'Repetir en un momento más tranquilo. Si se repite, buscar en pg_stat_activity un autovacuum o una consulta larga.';
END;
$$;

-- La empresa de quien pregunta, si su rol llega a `min_role`. Misma regla que
-- `is_account_member`, sin depender de la fila.
CREATE OR REPLACE FUNCTION public.member_account(min_role public.account_role_enum DEFAULT 'viewer')
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.account_id FROM public.profiles p
  WHERE p.user_id = auth.uid()
    AND public.account_role_rank(p.account_role) >= public.account_role_rank(min_role);
$$;
REVOKE ALL ON FUNCTION public.member_account(public.account_role_enum) FROM PUBLIC;
-- `anon` también: las políticas sin rol se evalúan para una petición sin sesión.
GRANT EXECUTE ON FUNCTION public.member_account(public.account_role_enum) TO anon, authenticated, service_role;

-- ------------------------------------------------------------
-- Políticas, por tabla
-- ------------------------------------------------------------

-- accounts
ALTER POLICY accounts_select ON public.accounts USING (id = (SELECT public.member_account()));
ALTER POLICY accounts_update ON public.accounts
  USING (id = (SELECT public.member_account('admin')))
  WITH CHECK (id = (SELECT public.member_account('admin')));

-- ad_accounts
ALTER POLICY ad_accounts_delete ON public.ad_accounts USING (account_id = (SELECT public.member_account('owner')));
ALTER POLICY ad_accounts_insert ON public.ad_accounts WITH CHECK (account_id = (SELECT public.member_account('owner')));
ALTER POLICY ad_accounts_select ON public.ad_accounts USING (account_id = (SELECT public.member_account()));
ALTER POLICY ad_accounts_update ON public.ad_accounts USING (account_id = (SELECT public.member_account('owner')));

-- ad_campaigns
ALTER POLICY ad_campaigns_delete ON public.ad_campaigns USING (account_id = (SELECT public.member_account('admin')) AND is_manual);
ALTER POLICY ad_campaigns_insert ON public.ad_campaigns WITH CHECK (account_id = (SELECT public.member_account('admin')) AND is_manual);
ALTER POLICY ad_campaigns_select ON public.ad_campaigns USING (account_id = (SELECT public.member_account()));
ALTER POLICY ad_campaigns_update ON public.ad_campaigns USING (account_id = (SELECT public.member_account('admin')));

-- ad_entities
ALTER POLICY ad_entities_select ON public.ad_entities USING (account_id = (SELECT public.member_account()));

-- ad_metrics_daily
ALTER POLICY ad_metrics_daily_delete ON public.ad_metrics_daily USING (account_id = (SELECT public.member_account('admin')) AND origin = 'manual');
ALTER POLICY ad_metrics_daily_insert ON public.ad_metrics_daily
  WITH CHECK (account_id = (SELECT public.member_account('admin')) AND origin = 'manual');
ALTER POLICY ad_metrics_daily_select ON public.ad_metrics_daily USING (account_id = (SELECT public.member_account()));
ALTER POLICY ad_metrics_daily_update ON public.ad_metrics_daily
  USING (account_id = (SELECT public.member_account('admin')) AND origin = 'manual')
  WITH CHECK (account_id = (SELECT public.member_account('admin')) AND origin = 'manual');

-- ai_configs
ALTER POLICY ai_configs_delete ON public.ai_configs USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_configs_insert ON public.ai_configs WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_configs_select ON public.ai_configs USING (account_id = (SELECT public.member_account()));
ALTER POLICY ai_configs_update ON public.ai_configs USING (account_id = (SELECT public.member_account('admin')));

-- ai_contact_memory
ALTER POLICY ai_contact_memory_read ON public.ai_contact_memory
  USING (account_id = (SELECT public.permitted_account('contacts.read')) AND value IS NOT NULL AND expires_at > now());

-- ai_conversation_state_events
ALTER POLICY ai_conversation_state_events_select ON public.ai_conversation_state_events
  USING (account_id = (SELECT public.permitted_account('conversations.read'))
    AND EXISTS (SELECT 1 FROM public.conversations c
      WHERE c.id = ai_conversation_state_events.conversation_id AND c.account_id = ai_conversation_state_events.account_id));

-- ai_conversation_summaries
ALTER POLICY ai_conversation_summaries_select ON public.ai_conversation_summaries
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = ai_conversation_summaries.conversation_id AND c.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_read ON public.ai_conversation_summaries
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = ai_conversation_summaries.conversation_id AND c.account_id = (SELECT public.permitted_account('conversations.read'))));

-- ai_knowledge_chunks
ALTER POLICY ai_knowledge_chunks_delete ON public.ai_knowledge_chunks USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_knowledge_chunks_insert ON public.ai_knowledge_chunks WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_knowledge_chunks_select ON public.ai_knowledge_chunks USING (account_id = (SELECT public.member_account()));
ALTER POLICY ai_knowledge_chunks_update ON public.ai_knowledge_chunks USING (account_id = (SELECT public.member_account('admin')));

-- ai_knowledge_documents
ALTER POLICY ai_knowledge_documents_delete ON public.ai_knowledge_documents USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_knowledge_documents_insert ON public.ai_knowledge_documents WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY ai_knowledge_documents_select ON public.ai_knowledge_documents USING (account_id = (SELECT public.member_account()));
ALTER POLICY ai_knowledge_documents_update ON public.ai_knowledge_documents USING (account_id = (SELECT public.member_account('admin')));

-- ai_learning_proposals
ALTER POLICY ai_learning_proposals_read ON public.ai_learning_proposals
  USING (account_id = (SELECT public.permitted_account('learning.approve'))
    OR (proposed_by = (SELECT auth.uid()) AND account_id = (SELECT public.permitted_account('learning.propose'))));

-- ai_usage_log
ALTER POLICY ai_usage_log_select ON public.ai_usage_log USING (account_id = (SELECT public.member_account('admin')));

-- api_keys
ALTER POLICY api_keys_delete ON public.api_keys USING (account_id = (SELECT public.member_account('owner')));
ALTER POLICY api_keys_insert ON public.api_keys WITH CHECK (account_id = (SELECT public.member_account('owner')));
ALTER POLICY api_keys_select ON public.api_keys USING (account_id = (SELECT public.member_account()));
ALTER POLICY api_keys_update ON public.api_keys USING (account_id = (SELECT public.member_account('owner')));

-- attribution_events
ALTER POLICY attribution_events_select ON public.attribution_events USING (account_id = (SELECT public.member_account()));

-- audit_log
ALTER POLICY audit_log_select ON public.audit_log USING (account_id = (SELECT public.member_account('owner')));

-- automation_logs
ALTER POLICY automation_logs_select ON public.automation_logs USING (account_id = (SELECT public.member_account()));

-- automation_steps
DROP POLICY IF EXISTS automation_steps_modify ON public.automation_steps;
DROP POLICY IF EXISTS automation_steps_insert ON public.automation_steps;
DROP POLICY IF EXISTS automation_steps_update ON public.automation_steps;
DROP POLICY IF EXISTS automation_steps_delete ON public.automation_steps;
CREATE POLICY automation_steps_insert ON public.automation_steps FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.automations a
    WHERE a.id = automation_steps.automation_id AND a.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY automation_steps_update ON public.automation_steps FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.automations a
    WHERE a.id = automation_steps.automation_id AND a.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY automation_steps_delete ON public.automation_steps FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.automations a
    WHERE a.id = automation_steps.automation_id AND a.account_id = (SELECT public.member_account('agent'))));
ALTER POLICY automation_steps_select ON public.automation_steps
  USING (EXISTS (SELECT 1 FROM public.automations a
    WHERE a.id = automation_steps.automation_id AND a.account_id = (SELECT public.member_account())));

-- automations
ALTER POLICY automations_delete ON public.automations USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY automations_insert ON public.automations WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY automations_select ON public.automations USING (account_id = (SELECT public.member_account()));
ALTER POLICY automations_update ON public.automations USING (account_id = (SELECT public.member_account('agent')));

-- broadcast_recipients
DROP POLICY IF EXISTS broadcast_recipients_modify ON public.broadcast_recipients;
DROP POLICY IF EXISTS broadcast_recipients_insert ON public.broadcast_recipients;
DROP POLICY IF EXISTS broadcast_recipients_update ON public.broadcast_recipients;
DROP POLICY IF EXISTS broadcast_recipients_delete ON public.broadcast_recipients;
CREATE POLICY broadcast_recipients_insert ON public.broadcast_recipients FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND b.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY broadcast_recipients_update ON public.broadcast_recipients FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND b.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY broadcast_recipients_delete ON public.broadcast_recipients FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND b.account_id = (SELECT public.member_account('admin'))));
ALTER POLICY broadcast_recipients_select ON public.broadcast_recipients
  USING (EXISTS (SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND b.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_read ON public.broadcast_recipients
  USING (EXISTS (SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND b.account_id = (SELECT public.permitted_account('contacts.read'))));

-- broadcast_settings
ALTER POLICY broadcast_settings_select ON public.broadcast_settings USING (account_id = (SELECT public.member_account()));

-- broadcasts
ALTER POLICY broadcasts_delete ON public.broadcasts USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY broadcasts_insert ON public.broadcasts WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY broadcasts_select ON public.broadcasts USING (account_id = (SELECT public.member_account()));
ALTER POLICY broadcasts_update ON public.broadcasts USING (account_id = (SELECT public.member_account('admin')));

-- call_sessions
ALTER POLICY call_sessions_select ON public.call_sessions
  USING (account_id = (SELECT public.permitted_account('calls.read_team'))
    OR (account_id = (SELECT public.permitted_account('calls.read_own')) AND answered_by = (SELECT auth.uid()))
    OR (account_id = (SELECT public.permitted_account('calls.control')) AND (SELECT auth.uid()) = ANY (ring_user_ids)));

-- contact_custom_values
DROP POLICY IF EXISTS contact_custom_values_modify ON public.contact_custom_values;
DROP POLICY IF EXISTS contact_custom_values_insert ON public.contact_custom_values;
DROP POLICY IF EXISTS contact_custom_values_update ON public.contact_custom_values;
DROP POLICY IF EXISTS contact_custom_values_delete ON public.contact_custom_values;
CREATE POLICY contact_custom_values_insert ON public.contact_custom_values FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY contact_custom_values_update ON public.contact_custom_values FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY contact_custom_values_delete ON public.contact_custom_values FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
ALTER POLICY contact_custom_values_select ON public.contact_custom_values
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_delete ON public.contact_custom_values
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))));
ALTER POLICY workspace_insert ON public.contact_custom_values
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.read')) AND c.account_id = (SELECT public.permitted_account('contacts.write'))));
ALTER POLICY workspace_read ON public.contact_custom_values
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.read'))));
ALTER POLICY workspace_update ON public.contact_custom_values
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_custom_values.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))));

-- contact_notes
ALTER POLICY contact_notes_delete ON public.contact_notes USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY contact_notes_insert ON public.contact_notes WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY contact_notes_select ON public.contact_notes USING (account_id = (SELECT public.member_account()));
ALTER POLICY contact_notes_update ON public.contact_notes USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY workspace_delete ON public.contact_notes USING (account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_insert ON public.contact_notes
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.read')) AND account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_update ON public.contact_notes
  USING (account_id = (SELECT public.permitted_account('contacts.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.write')));

-- contact_tags
DROP POLICY IF EXISTS contact_tags_modify ON public.contact_tags;
DROP POLICY IF EXISTS contact_tags_insert ON public.contact_tags;
DROP POLICY IF EXISTS contact_tags_update ON public.contact_tags;
DROP POLICY IF EXISTS contact_tags_delete ON public.contact_tags;
CREATE POLICY contact_tags_insert ON public.contact_tags FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY contact_tags_update ON public.contact_tags FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY contact_tags_delete ON public.contact_tags FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.member_account('agent'))));
ALTER POLICY contact_tags_select ON public.contact_tags
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_delete ON public.contact_tags
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))));
ALTER POLICY workspace_insert ON public.contact_tags
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.read')) AND c.account_id = (SELECT public.permitted_account('contacts.write'))));
ALTER POLICY workspace_read ON public.contact_tags
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.read'))));
ALTER POLICY workspace_update ON public.contact_tags
  USING (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.contacts c
    WHERE c.id = contact_tags.contact_id AND c.account_id = (SELECT public.permitted_account('contacts.write'))));

-- contact_tasks
ALTER POLICY contact_tasks_delete ON public.contact_tasks
  USING (account_id = (SELECT public.member_account())
    AND (created_by = (SELECT auth.uid()) OR account_id = (SELECT public.member_account('admin'))));
ALTER POLICY contact_tasks_insert ON public.contact_tasks
  WITH CHECK (account_id = (SELECT public.permitted_account('conversations.write')) AND created_by = (SELECT auth.uid())
    AND call_session_id IS NULL AND assigned_user_id IS NULL
    AND EXISTS (SELECT 1 FROM public.contacts c WHERE c.id = contact_tasks.contact_id AND c.account_id = contact_tasks.account_id)
    AND (conversation_id IS NULL OR EXISTS (SELECT 1 FROM public.conversations c
      WHERE c.id = contact_tasks.conversation_id AND c.account_id = contact_tasks.account_id AND c.contact_id = contact_tasks.contact_id)));
ALTER POLICY contact_tasks_select ON public.contact_tasks USING (account_id = (SELECT public.member_account()));
ALTER POLICY contact_tasks_update ON public.contact_tasks
  USING (account_id = (SELECT public.permitted_account('conversations.write'))
    AND (created_by = (SELECT auth.uid()) OR assigned_user_id = (SELECT auth.uid())
      OR account_id = (SELECT public.member_account('admin'))
      OR (call_session_id IS NOT NULL AND assigned_user_id IS NULL)));
ALTER POLICY workspace_delete ON public.contact_tasks USING (account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_insert ON public.contact_tasks
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.read')) AND account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_update ON public.contact_tasks
  USING (account_id = (SELECT public.permitted_account('contacts.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.write')));

-- contacts
ALTER POLICY contacts_delete ON public.contacts USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY contacts_insert ON public.contacts WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY contacts_select ON public.contacts USING (account_id = (SELECT public.member_account()));
ALTER POLICY contacts_update ON public.contacts USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY workspace_delete ON public.contacts USING (account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_insert ON public.contacts
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.read')) AND account_id = (SELECT public.permitted_account('contacts.write')));
ALTER POLICY workspace_update ON public.contacts
  USING (account_id = (SELECT public.permitted_account('contacts.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('contacts.write')));

-- conversations
ALTER POLICY conversations_delete ON public.conversations USING (account_id = (SELECT public.member_account('owner')));
ALTER POLICY conversations_insert ON public.conversations WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY conversations_select ON public.conversations USING (account_id = (SELECT public.member_account()));
ALTER POLICY conversations_update ON public.conversations USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY workspace_delete ON public.conversations USING (account_id = (SELECT public.permitted_account('conversations.write')));
ALTER POLICY workspace_insert ON public.conversations
  WITH CHECK (account_id = (SELECT public.permitted_account('conversations.read')) AND account_id = (SELECT public.permitted_account('conversations.write')));
ALTER POLICY workspace_update ON public.conversations
  USING (account_id = (SELECT public.permitted_account('conversations.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('conversations.write')));

-- custom_fields
ALTER POLICY custom_fields_delete ON public.custom_fields USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY custom_fields_insert ON public.custom_fields WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY custom_fields_select ON public.custom_fields USING (account_id = (SELECT public.member_account()));
ALTER POLICY custom_fields_update ON public.custom_fields USING (account_id = (SELECT public.member_account('admin')));

-- deals
ALTER POLICY deals_delete ON public.deals USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY deals_insert ON public.deals WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY deals_select ON public.deals USING (account_id = (SELECT public.member_account()));
ALTER POLICY deals_update ON public.deals USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY workspace_delete ON public.deals USING (account_id = (SELECT public.permitted_account('pipeline.write')));
ALTER POLICY workspace_insert ON public.deals
  WITH CHECK (account_id = (SELECT public.permitted_account('pipeline.read')) AND account_id = (SELECT public.permitted_account('pipeline.write')));
ALTER POLICY workspace_update ON public.deals
  USING (account_id = (SELECT public.permitted_account('pipeline.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('pipeline.write')));

-- flow_nodes
DROP POLICY IF EXISTS flow_nodes_modify ON public.flow_nodes;
DROP POLICY IF EXISTS flow_nodes_insert ON public.flow_nodes;
DROP POLICY IF EXISTS flow_nodes_update ON public.flow_nodes;
DROP POLICY IF EXISTS flow_nodes_delete ON public.flow_nodes;
CREATE POLICY flow_nodes_insert ON public.flow_nodes FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND f.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY flow_nodes_update ON public.flow_nodes FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND f.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY flow_nodes_delete ON public.flow_nodes FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND f.account_id = (SELECT public.member_account('admin'))));
ALTER POLICY flow_nodes_select ON public.flow_nodes
  USING (EXISTS (SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND f.account_id = (SELECT public.member_account())));

-- flow_run_events
ALTER POLICY flow_run_events_select ON public.flow_run_events
  USING (EXISTS (SELECT 1 FROM public.flow_runs r
    WHERE r.id = flow_run_events.flow_run_id AND r.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_read ON public.flow_run_events
  USING (EXISTS (SELECT 1 FROM public.flow_runs r
    WHERE r.id = flow_run_events.flow_run_id AND r.account_id = (SELECT public.permitted_account('conversations.read'))));

-- flow_runs
ALTER POLICY flow_runs_select ON public.flow_runs USING (account_id = (SELECT public.member_account()));

-- flows
ALTER POLICY flows_delete ON public.flows USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY flows_insert ON public.flows WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY flows_select ON public.flows USING (account_id = (SELECT public.member_account()));
ALTER POLICY flows_update ON public.flows USING (account_id = (SELECT public.member_account('admin')));

-- member_presence
ALTER POLICY member_presence_select ON public.member_presence USING (account_id = (SELECT public.member_account()));

-- message_reactions
DROP POLICY IF EXISTS message_reactions_modify ON public.message_reactions;
DROP POLICY IF EXISTS message_reactions_insert ON public.message_reactions;
DROP POLICY IF EXISTS message_reactions_update ON public.message_reactions;
DROP POLICY IF EXISTS message_reactions_delete ON public.message_reactions;
CREATE POLICY message_reactions_insert ON public.message_reactions FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY message_reactions_update ON public.message_reactions FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY message_reactions_delete ON public.message_reactions FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.member_account('agent'))));
ALTER POLICY message_reactions_select ON public.message_reactions
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_delete ON public.message_reactions
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))));
ALTER POLICY workspace_insert ON public.message_reactions
  WITH CHECK (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.permitted_account('conversations.read')) AND c.account_id = (SELECT public.permitted_account('conversations.write'))));
ALTER POLICY workspace_read ON public.message_reactions
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.permitted_account('conversations.read'))));
ALTER POLICY workspace_update ON public.message_reactions
  USING (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.id = message_reactions.message_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))));

-- message_templates
ALTER POLICY message_templates_delete ON public.message_templates USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY message_templates_insert ON public.message_templates WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY message_templates_select ON public.message_templates USING (account_id = (SELECT public.member_account()));
ALTER POLICY message_templates_update ON public.message_templates USING (account_id = (SELECT public.member_account('admin')));

-- messages
DROP POLICY IF EXISTS messages_modify ON public.messages;
DROP POLICY IF EXISTS messages_insert ON public.messages;
DROP POLICY IF EXISTS messages_update ON public.messages;
DROP POLICY IF EXISTS messages_delete ON public.messages;
CREATE POLICY messages_insert ON public.messages FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY messages_update ON public.messages FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.member_account('agent'))));
CREATE POLICY messages_delete ON public.messages FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.member_account('agent'))));
ALTER POLICY messages_select ON public.messages
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_delete ON public.messages
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))));
ALTER POLICY workspace_insert ON public.messages
  WITH CHECK (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.permitted_account('conversations.read')) AND c.account_id = (SELECT public.permitted_account('conversations.write'))));
ALTER POLICY workspace_update ON public.messages
  USING (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id AND c.account_id = (SELECT public.permitted_account('conversations.write'))));

-- notifications
ALTER POLICY notifications_select ON public.notifications USING (user_id = (SELECT auth.uid()));
ALTER POLICY notifications_update ON public.notifications
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
ALTER POLICY workspace_notification_read ON public.notifications
  USING (account_id = (SELECT public.member_account()) AND CASE
    WHEN type IN ('conversation_assigned', 'ai_handoff', 'incoming_message') THEN account_id = (SELECT public.permitted_account('conversations.read'))
    WHEN type = 'deal_assigned' THEN account_id = (SELECT public.permitted_account('pipeline.read'))
    WHEN type = 'missed_call' THEN account_id = (SELECT public.permitted_account('calls.control'))
    WHEN type = 'task_due' THEN account_id = (SELECT public.permitted_account('contacts.read'))
    ELSE true END);

-- pipeline_stages
DROP POLICY IF EXISTS pipeline_stages_modify ON public.pipeline_stages;
DROP POLICY IF EXISTS pipeline_stages_insert ON public.pipeline_stages;
DROP POLICY IF EXISTS pipeline_stages_update ON public.pipeline_stages;
DROP POLICY IF EXISTS pipeline_stages_delete ON public.pipeline_stages;
CREATE POLICY pipeline_stages_insert ON public.pipeline_stages FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY pipeline_stages_update ON public.pipeline_stages FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.member_account('admin'))));
CREATE POLICY pipeline_stages_delete ON public.pipeline_stages FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.member_account('admin'))));
ALTER POLICY pipeline_stages_select ON public.pipeline_stages
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.member_account())));
ALTER POLICY workspace_delete ON public.pipeline_stages
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.permitted_account('pipeline.write'))));
ALTER POLICY workspace_insert ON public.pipeline_stages
  WITH CHECK (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.permitted_account('pipeline.read')) AND p.account_id = (SELECT public.permitted_account('pipeline.write'))));
ALTER POLICY workspace_read ON public.pipeline_stages
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.permitted_account('pipeline.read'))));
ALTER POLICY workspace_update ON public.pipeline_stages
  USING (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.permitted_account('pipeline.write'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.pipelines p
    WHERE p.id = pipeline_stages.pipeline_id AND p.account_id = (SELECT public.permitted_account('pipeline.write'))));

-- pipelines
ALTER POLICY pipelines_delete ON public.pipelines USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY pipelines_insert ON public.pipelines WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY pipelines_select ON public.pipelines USING (account_id = (SELECT public.member_account()));
ALTER POLICY pipelines_update ON public.pipelines USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY workspace_delete ON public.pipelines USING (account_id = (SELECT public.permitted_account('pipeline.write')));
ALTER POLICY workspace_insert ON public.pipelines
  WITH CHECK (account_id = (SELECT public.permitted_account('pipeline.read')) AND account_id = (SELECT public.permitted_account('pipeline.write')));
ALTER POLICY workspace_update ON public.pipelines
  USING (account_id = (SELECT public.permitted_account('pipeline.write')))
  WITH CHECK (account_id = (SELECT public.permitted_account('pipeline.write')));

-- profiles
ALTER POLICY profiles_select ON public.profiles
  USING (user_id = (SELECT auth.uid()) OR account_id = (SELECT public.member_account()));
ALTER POLICY profiles_update ON public.profiles
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
ALTER POLICY workspace_member_read ON public.profiles
  USING (user_id = (SELECT auth.uid()) OR account_id = (SELECT public.permitted_account('members.read')));

-- quick_replies
ALTER POLICY quick_replies_delete ON public.quick_replies USING (account_id = (SELECT public.member_account('agent')));
ALTER POLICY quick_replies_insert ON public.quick_replies WITH CHECK (account_id = (SELECT public.member_account('agent')));
ALTER POLICY quick_replies_select ON public.quick_replies USING (account_id = (SELECT public.member_account()));
ALTER POLICY quick_replies_update ON public.quick_replies USING (account_id = (SELECT public.member_account('agent')));

-- tags
ALTER POLICY tags_delete ON public.tags USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY tags_insert ON public.tags WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY tags_select ON public.tags USING (account_id = (SELECT public.member_account()));
ALTER POLICY tags_update ON public.tags USING (account_id = (SELECT public.member_account('admin')));

-- tracked_links
ALTER POLICY tracked_links_delete ON public.tracked_links USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY tracked_links_insert ON public.tracked_links WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY tracked_links_select ON public.tracked_links USING (account_id = (SELECT public.member_account()));
ALTER POLICY tracked_links_update ON public.tracked_links USING (account_id = (SELECT public.member_account('admin')));

-- webhook_endpoints
ALTER POLICY webhook_endpoints_delete ON public.webhook_endpoints USING (account_id = (SELECT public.member_account('admin')));
ALTER POLICY webhook_endpoints_insert ON public.webhook_endpoints WITH CHECK (account_id = (SELECT public.member_account('admin')));
ALTER POLICY webhook_endpoints_select ON public.webhook_endpoints USING (account_id = (SELECT public.member_account()));
ALTER POLICY webhook_endpoints_update ON public.webhook_endpoints USING (account_id = (SELECT public.member_account('admin')));

-- whatsapp_config
ALTER POLICY whatsapp_config_delete ON public.whatsapp_config USING (account_id = (SELECT public.member_account('owner')));
ALTER POLICY whatsapp_config_insert ON public.whatsapp_config WITH CHECK (account_id = (SELECT public.member_account('owner')));
ALTER POLICY whatsapp_config_select ON public.whatsapp_config USING (account_id = (SELECT public.member_account('owner')));
ALTER POLICY whatsapp_config_update ON public.whatsapp_config USING (account_id = (SELECT public.member_account('owner')));

-- ------------------------------------------------------------
-- Pasos de una automatización
-- ------------------------------------------------------------

-- Sustituye todos los pasos, o ninguno si uno no es válido. La aplicación
-- funciona sin ella: si falta, borra e inserta en dos llamadas.
CREATE OR REPLACE FUNCTION public.replace_automation_steps(p_automation uuid, p_steps jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  -- Dos guardados a la vez van uno detrás de otro.
  PERFORM 1 FROM public.automations WHERE id = p_automation FOR UPDATE;
  DELETE FROM public.automation_steps WHERE automation_id = p_automation;
  INSERT INTO public.automation_steps (id, automation_id, parent_step_id, branch, step_type, step_config, position)
  SELECT s.id, p_automation, s.parent_step_id, s.branch, s.step_type, s.step_config, s.position
  FROM jsonb_to_recordset(p_steps)
    AS s(id uuid, parent_step_id uuid, branch text, step_type text, step_config jsonb, position integer);
END;
$$;
REVOKE ALL ON FUNCTION public.replace_automation_steps(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_automation_steps(uuid, jsonb) TO service_role;

INSERT INTO public.schema_release (version, bundle)
VALUES ('082', 'supabase/migrations/082_policies_once_per_query.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  083_list_and_reference_indexes.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 083_list_and_reference_indexes
--
--   1. Índices con el orden de las listas: hilo, bandeja, contactos y panel
--      (DB-002). Sin ellos cada página lee y ordena la tabla entera.
--   2. Índices de las columnas que apuntan a un contacto, una conversación o
--      un mensaje, que se recorren al entrar un mensaje y al borrar (DB-003).
--   3. Fuera seis índices que son el principio de otro (DB-007).
--   4. Una reacción la escribe solo su autor (REACTIONS-OWNER).
--
-- CUÁNDO: ANTES de desplegar, y antes de la 082. Las versiones anteriores de
-- la aplicación funcionan igual. Idempotente.
--
-- EN UNA INSTALACIÓN CON DATOS no ejecutar este archivo (DB-006): crear un
-- índice impide escribir en la tabla mientras dura, y aquí todos comparten
-- transacción. Ejecutar sus sentencias de una en una, fuera de transacción y
-- con CONCURRENTLY (`CREATE INDEX CONCURRENTLY IF NOT EXISTS …`, `DROP INDEX
-- CONCURRENTLY IF EXISTS …`); comprobar que ninguno quedó inválido
-- (`SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid`) y, al
-- final, este archivo, que entonces solo añade el punto 4 y lo registra. Con
-- la base vacía, tal cual.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- Con un índice a medias, `IF NOT EXISTS` lo daría por bueno.
DO $$
DECLARE v_invalid text;
BEGIN
  SELECT string_agg(i.indexrelid::regclass::text, ', ') INTO v_invalid
  FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
  WHERE c.relnamespace = 'public'::regnamespace AND NOT i.indisvalid;
  IF v_invalid IS NOT NULL THEN
    RAISE EXCEPTION '083: índices a medias: %', v_invalid USING HINT = 'DROP INDEX CONCURRENTLY y crearlos otra vez.';
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 1. Orden de las listas
-- ------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_messages_conversation_recent ON public.messages (conversation_id, created_at DESC, id DESC);
-- Panel: lo último y lo de los últimos días, sin recorrer el histórico.
CREATE INDEX IF NOT EXISTS idx_messages_created ON public.messages (created_at);
CREATE INDEX IF NOT EXISTS idx_contacts_account_recent ON public.contacts (account_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_account_recent ON public.conversations (account_id, last_message_at DESC NULLS LAST, id DESC);
CREATE INDEX IF NOT EXISTS idx_automation_logs_account_recent ON public.automation_logs (account_id, created_at DESC);

-- ------------------------------------------------------------
-- 2. Referencias
-- ------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_contact ON public.broadcast_recipients (contact_id);
CREATE INDEX IF NOT EXISTS idx_deals_contact ON public.deals (contact_id);
CREATE INDEX IF NOT EXISTS idx_notifications_contact ON public.notifications (contact_id);
CREATE INDEX IF NOT EXISTS idx_notifications_conversation ON public.notifications (conversation_id);
CREATE INDEX IF NOT EXISTS idx_contact_notes_contact ON public.contact_notes (contact_id);
CREATE INDEX IF NOT EXISTS idx_automation_logs_contact ON public.automation_logs (contact_id);
-- Al borrar una conversación se busca aquí por cada uno de sus mensajes.
CREATE INDEX IF NOT EXISTS idx_flow_runs_last_prompt ON public.flow_runs (last_prompt_message_id) WHERE last_prompt_message_id IS NOT NULL;

-- ------------------------------------------------------------
-- 3. Repetidos. Entre paréntesis, los que hacen su trabajo.
-- ------------------------------------------------------------

-- (idx_messages_summary_conversation, idx_messages_conversation_recent)
DROP INDEX IF EXISTS public.idx_messages_conversation;
-- (idx_contacts_account_source, idx_contacts_account_recent)
DROP INDEX IF EXISTS public.idx_contacts_account;
-- (idx_conversations_ai_summary_scan, idx_conversations_account_recent)
DROP INDEX IF EXISTS public.idx_conversations_account;
-- (contact_tags_contact_id_tag_id_key)
DROP INDEX IF EXISTS public.idx_contact_tags_contact;
-- (idx_broadcast_recipients_broadcast_status)
DROP INDEX IF EXISTS public.idx_broadcast_recipients_broadcast;
-- (idx_automation_logs_account_recent)
DROP INDEX IF EXISTS public.idx_automation_logs_account;

-- ------------------------------------------------------------
-- 4. Reacciones: cada persona, las suyas. Las del cliente las guarda el
--    servidor al recibirlas de WhatsApp. Se suma a las reglas de empresa y de
--    permisos, y leerlas no cambia.
-- ------------------------------------------------------------

DROP POLICY IF EXISTS own_reaction_insert ON public.message_reactions;
CREATE POLICY own_reaction_insert ON public.message_reactions AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (actor_type = 'agent' AND actor_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS own_reaction_update ON public.message_reactions;
CREATE POLICY own_reaction_update ON public.message_reactions AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (actor_type = 'agent' AND actor_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS own_reaction_delete ON public.message_reactions;
CREATE POLICY own_reaction_delete ON public.message_reactions AS RESTRICTIVE FOR DELETE TO authenticated
  USING (actor_type = 'agent' AND actor_id = (SELECT auth.uid()));

INSERT INTO public.schema_release (version, bundle)
VALUES ('083', 'supabase/migrations/083_list_and_reference_indexes.sql')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ############################################################
-- ##  084_reports_and_inbox.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 084_reports_and_inbox
--
--   1. Cifras del panel, embudos, anuncios y consumo de IA, sumadas en la
--      base, por moneda y con la zona horaria de la empresa.
--   2. Bandeja: un pulso con lo que cambió, la búsqueda y los filtros por
--      páginas, y los conteos de las colas.
--   3. Reparto de negocios con la carga completa.
--
-- Todas son SECURITY INVOKER: cada persona obtiene lo que sus permisos le
-- dejan leer fila a fila, ni más ni menos. Las que devuelven jsonb lo hacen
-- para no depender del límite de filas de la API.
--
-- Se aplica ANTES de desplegar. Solo añade funciones: la aplicación anterior
-- no las llama y sigue igual. Necesita la 080. Idempotente. Ejecutar en una
-- transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Informes
-- ------------------------------------------------------------

-- Empresa de quien pregunta, con su zona horaria y el inicio de su día.
CREATE OR REPLACE FUNCTION public.report_scope(
  OUT account_id uuid, OUT time_zone text, OUT today timestamp
) LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT a.id, a.timezone, date_trunc('day', now() AT TIME ZONE a.timezone)
  FROM public.profiles p JOIN public.accounts a ON a.id = p.account_id
  WHERE p.user_id = (SELECT auth.uid());
$$;

-- `deals.currency` no tiene restricción: ’usd’ y ’ USD’ son la misma moneda.
CREATE OR REPLACE FUNCTION public.currency_code(p_currency text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT coalesce(nullif(upper(btrim(p_currency)), ''), 'USD');
$$;

CREATE OR REPLACE FUNCTION public.dashboard_metrics() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT s.account_id,
      s.today AT TIME ZONE s.time_zone AS today,
      (s.today - interval '1 day') AT TIME ZONE s.time_zone AS yesterday
    FROM public.report_scope() s
  ), chats AS (
    SELECT count(*) AS open,
      count(*) FILTER (WHERE c.created_at >= me.today) AS new_today,
      count(*) FILTER (WHERE c.created_at >= me.yesterday AND c.created_at < me.today) AS new_yesterday
    FROM me JOIN public.conversations c ON c.account_id = me.account_id AND c.status = 'open'
  ), people AS (
    SELECT count(*) FILTER (WHERE k.created_at >= me.today) AS today,
      count(*) FILTER (WHERE k.created_at < me.today) AS yesterday
    FROM me JOIN public.contacts k ON k.account_id = me.account_id AND k.created_at >= me.yesterday
  ), sent AS (
    SELECT count(*) FILTER (WHERE m.created_at >= (SELECT today FROM me)) AS today,
      count(*) FILTER (WHERE m.created_at < (SELECT today FROM me)) AS yesterday
    FROM public.messages m
    WHERE m.sender_type = 'agent' AND m.created_at >= (SELECT yesterday FROM me)
  ), money AS (
    SELECT public.currency_code(d.currency) AS currency, count(*) AS deals, sum(d.value) AS value
    FROM me JOIN public.deals d ON d.account_id = me.account_id AND d.status = 'open'
    GROUP BY 1
  )
  SELECT jsonb_build_object(
    'open_conversations', chats.open,
    'new_conversations_today', chats.new_today,
    'new_conversations_yesterday', chats.new_yesterday,
    'contacts_today', people.today,
    'contacts_yesterday', people.yesterday,
    'messages_today', sent.today,
    'messages_yesterday', sent.yesterday,
    'open_deals', (SELECT coalesce(jsonb_agg(to_jsonb(money) ORDER BY deals DESC, currency), '[]'::jsonb) FROM money)
  ) FROM chats, people, sent;
$$;

-- Mensajes por día de la empresa, con los días sin actividad a cero.
CREATE OR REPLACE FUNCTION public.dashboard_message_series(p_days integer) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT s.time_zone, s.today,
      (s.today - make_interval(days => least(greatest(p_days, 1), 366) - 1)) AS first_day
    FROM public.report_scope() s
  ), counted AS (
    SELECT (m.created_at AT TIME ZONE (SELECT time_zone FROM me))::date AS day,
      count(*) FILTER (WHERE m.sender_type = 'customer') AS incoming,
      count(*) FILTER (WHERE m.sender_type <> 'customer') AS outgoing
    FROM public.messages m
    WHERE m.created_at >= (SELECT first_day AT TIME ZONE time_zone FROM me)
    GROUP BY 1
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'day', d.day::date, 'incoming', coalesce(c.incoming, 0), 'outgoing', coalesce(c.outgoing, 0)
  ) ORDER BY d.day), '[]'::jsonb)
  FROM me CROSS JOIN LATERAL generate_series(me.first_day, me.today, interval '1 day') AS d(day)
  LEFT JOIN counted c ON c.day = d.day::date;
$$;

-- Negocios abiertos por etapa y moneda, en el orden de las etapas.
CREATE OR REPLACE FUNCTION public.dashboard_open_deals() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH totals AS (
    SELECT d.stage_id, public.currency_code(d.currency) AS currency, count(*) AS deals, sum(d.value) AS value
    FROM public.deals d
    WHERE d.account_id = (SELECT account_id FROM public.report_scope()) AND d.status = 'open'
    GROUP BY 1, 2
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'name', s.name, 'color', s.color, 'currency', t.currency, 'deals', t.deals, 'value', t.value
  ) ORDER BY s.position, s.id, t.currency), '[]'::jsonb)
  FROM totals t JOIN public.pipeline_stages s ON s.id = t.stage_id;
$$;

-- Minutos entre el primer mensaje sin contestar de un cliente y la respuesta
-- siguiente, en los últimos 14 días. Varios mensajes seguidos cuentan una vez.
CREATE OR REPLACE FUNCTION public.dashboard_response_time() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (SELECT * FROM public.report_scope()),
  recent AS (
    SELECT m.conversation_id, m.created_at, m.id, m.sender_type = 'customer' AS inbound,
      lag(m.sender_type = 'customer') OVER thread AS previous
    FROM public.messages m
    WHERE m.created_at >= (SELECT (today - interval '13 days') AT TIME ZONE time_zone FROM me)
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

-- Un embudo entero, sin repetir negocios: cada fila es una etapa, un
-- vendedor, un estado y una moneda. `closed_this_month` son los ganados o
-- perdidos desde el día 1 del mes de la empresa.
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
        AND coalesce(d.closed_at, d.updated_at, d.created_at) >= me.month_start) AS closed_this_month
    FROM me JOIN public.deals d ON d.account_id = me.account_id AND d.pipeline_id = p_pipeline_id
    GROUP BY 1, 2, 3, 4
  ) g;
$$;

-- Los negocios más recientes de cada etapa, para abrir el tablero.
CREATE OR REPLACE FUNCTION public.pipeline_board(
  p_pipeline_id uuid, p_assigned_to uuid DEFAULT NULL, p_per_stage integer DEFAULT 50
) RETURNS SETOF public.deals
LANGUAGE sql STABLE ROWS 250 SET search_path = '' AS $$
  SELECT d.* FROM public.pipeline_stages s
  CROSS JOIN LATERAL (
    SELECT * FROM public.deals d
    WHERE d.stage_id = s.id AND (p_assigned_to IS NULL OR d.assigned_to = p_assigned_to)
    ORDER BY d.created_at DESC, d.id DESC
    LIMIT least(greatest(p_per_stage, 1), 1000)
  ) d
  WHERE s.pipeline_id = p_pipeline_id;
$$;

-- Cada campaña con su gasto y sus ventas por moneda. El gasto va por días
-- del calendario de la empresa; contactos y ventas, por instante.
CREATE OR REPLACE FUNCTION public.campaign_report(p_since timestamptz, p_until timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT account_id, (p_since AT TIME ZONE time_zone)::date AS first_day, (p_until AT TIME ZONE time_zone)::date AS last_day
    FROM public.report_scope()
  ), spend AS (
    SELECT campaign_id, jsonb_agg(jsonb_build_object('currency', currency, 'value', spend) ORDER BY currency) AS spend,
      sum(impressions) AS impressions, sum(clicks) AS clicks, sum(messaging_started) AS messaging_started
    FROM (
      SELECT m.campaign_id, public.currency_code(m.currency) AS currency, sum(m.spend) AS spend,
        sum(m.impressions) AS impressions, sum(m.clicks) AS clicks, sum(m.messaging_started) AS messaging_started
      FROM me JOIN public.ad_metrics_daily m
        ON m.account_id = me.account_id AND m.date BETWEEN me.first_day AND me.last_day
      GROUP BY 1, 2
    ) by_currency GROUP BY campaign_id
  ), attributed AS MATERIALIZED (
    -- Una sola lectura de cada tabla: los permisos se comprueban fila a fila.
    SELECT k.id, k.source_campaign_id AS external_id, k.created_at
    FROM public.contacts k
    WHERE k.account_id = (SELECT account_id FROM me) AND k.source_campaign_id IS NOT NULL
  ), won AS MATERIALIZED (
    SELECT d.contact_id, public.currency_code(d.currency) AS currency, d.value
    FROM public.deals d
    WHERE d.account_id = (SELECT account_id FROM me) AND d.status = 'won' AND d.closed_at BETWEEN p_since AND p_until
  ), leads AS (
    SELECT external_id, count(*) AS leads FROM attributed
    WHERE created_at BETWEEN p_since AND p_until GROUP BY 1
  ), sales AS (
    SELECT external_id, sum(deals) AS deals,
      jsonb_agg(jsonb_build_object('currency', currency, 'value', value) ORDER BY currency) AS revenue
    FROM (
      SELECT a.external_id, won.currency, count(*) AS deals, sum(won.value) AS value
      FROM won JOIN attributed a ON a.id = won.contact_id
      GROUP BY 1, 2
    ) by_currency GROUP BY external_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name, 'platform', coalesce(a.platform, 'other'),
    'effective_status', c.effective_status, 'currency', public.currency_code(c.currency), 'is_manual', c.is_manual,
    'spend', coalesce(spend.spend, '[]'::jsonb), 'impressions', coalesce(spend.impressions, 0),
    'clicks', coalesce(spend.clicks, 0), 'messaging_started', spend.messaging_started,
    'leads', coalesce(leads.leads, 0), 'deals_won', coalesce(sales.deals, 0),
    'revenue', coalesce(sales.revenue, '[]'::jsonb)
  ) ORDER BY c.name, c.id), '[]'::jsonb)
  FROM me JOIN public.ad_campaigns c ON c.account_id = me.account_id
  LEFT JOIN public.ad_accounts a ON a.id = c.ad_account_id
  LEFT JOIN spend ON spend.campaign_id = c.id
  LEFT JOIN leads ON leads.external_id = c.external_id
  LEFT JOIN sales ON sales.external_id = c.external_id;
$$;

CREATE OR REPLACE FUNCTION public.ai_usage_report(p_days integer) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT account_id, time_zone, today, today - make_interval(days => least(greatest(p_days, 1), 366) - 1) AS first_day
    FROM public.report_scope()
  ), grouped AS MATERIALIZED (
    SELECT (u.created_at AT TIME ZONE me.time_zone)::date AS day, u.mode, u.provider, u.model, count(*) AS calls,
      sum(u.prompt_tokens) AS prompt, sum(u.completion_tokens) AS completion, sum(u.total_tokens) AS tokens
    FROM me JOIN public.ai_usage_log u
      ON u.account_id = me.account_id AND u.created_at >= me.first_day AT TIME ZONE me.time_zone
    GROUP BY 1, 2, 3, 4
  )
  SELECT jsonb_build_object(
    'totals', (SELECT jsonb_build_object('calls', coalesce(sum(calls), 0), 'prompt_tokens', coalesce(sum(prompt), 0),
      'completion_tokens', coalesce(sum(completion), 0), 'total_tokens', coalesce(sum(tokens), 0)) FROM grouped),
    'by_mode', (SELECT jsonb_object_agg(m.mode, jsonb_build_object('calls', coalesce(g.calls, 0), 'tokens', coalesce(g.tokens, 0)))
      FROM unnest(ARRAY['auto_reply', 'draft', 'summary']) AS m(mode)
      LEFT JOIN (SELECT mode, sum(calls) AS calls, sum(tokens) AS tokens FROM grouped GROUP BY 1) g USING (mode)),
    'by_model', (SELECT coalesce(jsonb_agg(to_jsonb(g) ORDER BY tokens DESC, model, provider), '[]'::jsonb) FROM (
      SELECT model, provider, sum(calls) AS calls, sum(tokens) AS tokens FROM grouped GROUP BY 1, 2) g),
    'daily', (SELECT jsonb_agg(jsonb_build_object('date', d.day::date,
        'tokens', coalesce(g.tokens, 0), 'calls', coalesce(g.calls, 0)) ORDER BY d.day)
      FROM me CROSS JOIN LATERAL generate_series(me.first_day, me.today, interval '1 day') AS d(day)
      LEFT JOIN (SELECT day, sum(calls) AS calls, sum(tokens) AS tokens FROM grouped GROUP BY 1) g ON g.day = d.day::date)
  );
$$;

-- ------------------------------------------------------------
-- 2. Reparto: quien tiene menos negocios abiertos; a igualdad, el más antiguo.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.least_loaded_member(p_account_id uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p.id FROM public.profiles p
  LEFT JOIN (
    SELECT d.assigned_to, count(*) AS deals FROM public.deals d
    WHERE d.account_id = p_account_id AND d.status = 'open' AND d.assigned_to IS NOT NULL
    GROUP BY 1
  ) held ON held.assigned_to = p.id
  WHERE p.account_id = p_account_id
  ORDER BY coalesce(held.deals, 0), p.created_at, p.id
  LIMIT 1;
$$;

-- ------------------------------------------------------------
-- 3. Bandeja
-- ------------------------------------------------------------

-- Lo que una pestaña en reposo pregunta cada 15 s. Sin `p_since`, los chats
-- sin leer; con él, los que cambiaron desde entonces. `more` avisa de que no
-- caben y hay que releer la lista. `access` cambia con el rol o los permisos.
CREATE OR REPLACE FUNCTION public.inbox_pulse(p_since timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT p.account_id, p.user_id, p.account_role FROM public.profiles p WHERE p.user_id = (SELECT auth.uid())
  ), counted AS (
    SELECT count(*) AS total,
      count(*) FILTER (WHERE c.unread_count > 0) AS unread,
      count(*) FILTER (WHERE c.assigned_agent_id = (SELECT user_id FROM me)) AS mine,
      count(*) FILTER (WHERE c.assigned_agent_id IS NULL) AS unassigned,
      count(*) FILTER (WHERE c.assigned_agent_id IS NULL AND NOT c.ai_autoreply_disabled AND c.status = 'open') AS ai
    FROM public.conversations c WHERE c.account_id = (SELECT account_id FROM me)
  ), changed AS (
    SELECT c.id, c.unread_count, c.unread_revision, c.updated_at, c.last_inbox_message_id
    FROM public.conversations c
    WHERE c.account_id = (SELECT account_id FROM me)
      AND CASE WHEN p_since IS NULL THEN c.unread_count > 0 ELSE c.updated_at >= p_since END
    ORDER BY c.updated_at DESC, c.id LIMIT 501
  )
  SELECT jsonb_build_object(
    'at', now(),
    'unread', counted.unread,
    'queues', jsonb_build_object('all', counted.total, 'mine', counted.mine, 'unassigned', counted.unassigned,
      'ai', counted.ai, 'team', counted.total - counted.mine - counted.unassigned),
    'rows', (SELECT coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) FROM (SELECT * FROM changed LIMIT 500) r),
    'more', (SELECT count(*) > 500 FROM changed),
    'notifications', (SELECT count(*) FROM public.notifications n
      WHERE n.user_id = (SELECT user_id FROM me) AND n.read_at IS NULL),
    'ringing', (SELECT s.id FROM public.call_sessions s
      WHERE s.account_id = (SELECT account_id FROM me) AND s.status = 'ringing' AND s.expires_at > now()
        AND s.ring_user_ids @> ARRAY[(SELECT user_id FROM me)]
      ORDER BY s.expires_at LIMIT 1),
    'calls', EXISTS (SELECT FROM public.call_sessions s
      WHERE s.account_id = (SELECT account_id FROM me) AND s.expires_at > now() - interval '30 days'
        AND s.ring_user_ids @> ARRAY[(SELECT user_id FROM me)]),
    'access', (SELECT md5(concat_ws('|', me.account_id, me.account_role, (
      SELECT string_agg(granted, ',' ORDER BY granted) FROM public.get_workspace_permissions(me.account_id) AS granted)))
      FROM me)
  ) FROM counted;
$$;

-- Una página de la lista con los mismos filtros que la pantalla. El cursor es
-- la última fila recibida; sin `p_cursor_id`, desde el principio.
-- El plan se calcula con los filtros de cada llamada: de otro modo los que no
-- se usan impedirían aprovechar el índice del orden.
CREATE OR REPLACE FUNCTION public.inbox_page(
  p_status text DEFAULT 'all', p_queue text DEFAULT 'all', p_search text DEFAULT NULL,
  p_tag_ids uuid[] DEFAULT NULL, p_company text DEFAULT NULL, p_unreplied boolean DEFAULT false,
  p_oldest_first boolean DEFAULT false, p_cursor_at timestamptz DEFAULT NULL, p_cursor_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 100
) RETURNS SETOF public.conversations
LANGUAGE plpgsql STABLE ROWS 100 SET search_path = '' SET plan_cache_mode = 'force_custom_plan' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_account uuid := (SELECT p.account_id FROM public.profiles p WHERE p.user_id = v_user);
  -- Lo escrito es texto: sus comodines se buscan tal cual.
  v_like text := '%' || regexp_replace(nullif(btrim(p_search), ''), '([\\%_])', '\\\1', 'g') || '%';
  v_limit integer := least(greatest(p_limit, 1), 500);
BEGIN
  IF p_oldest_first THEN
    RETURN QUERY SELECT c.* FROM public.conversations c
    WHERE c.account_id = v_account
      AND (p_cursor_id IS NULL
        OR (p_cursor_at IS NULL AND (c.last_message_at IS NOT NULL OR c.id > p_cursor_id))
        OR (p_cursor_at IS NOT NULL AND (c.last_message_at, c.id) > (p_cursor_at, p_cursor_id)))
      AND (p_status = 'all' OR (p_status = 'unread' AND c.unread_count > 0)
        OR (p_status = 'snoozed' AND c.status = 'pending' AND c.snoozed_until IS NOT NULL) OR c.status = p_status)
      AND (p_queue = 'all' OR (p_queue = 'mine' AND c.assigned_agent_id = v_user)
        OR (p_queue = 'unassigned' AND c.assigned_agent_id IS NULL)
        OR (p_queue = 'team' AND c.assigned_agent_id <> v_user)
        OR (p_queue = 'ai' AND c.assigned_agent_id IS NULL AND NOT c.ai_autoreply_disabled AND c.status = 'open'))
      AND (NOT p_unreplied OR c.last_inbox_sender = 'customer')
      AND (p_tag_ids IS NULL OR c.contact_id IN (SELECT t.contact_id FROM public.contact_tags t WHERE t.tag_id = ANY (p_tag_ids)))
      AND (p_company IS NULL OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND btrim(k.company) = p_company))
      AND (v_like IS NULL OR c.last_message_text ILIKE v_like OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND (k.name ILIKE v_like OR k.phone ILIKE v_like)))
    ORDER BY c.last_message_at NULLS FIRST, c.id LIMIT v_limit;
  ELSE
    RETURN QUERY SELECT c.* FROM public.conversations c
    WHERE c.account_id = v_account
      AND (p_cursor_id IS NULL
        OR (p_cursor_at IS NULL AND c.last_message_at IS NULL AND c.id < p_cursor_id)
        OR (p_cursor_at IS NOT NULL AND (c.last_message_at IS NULL OR (c.last_message_at, c.id) < (p_cursor_at, p_cursor_id))))
      AND (p_status = 'all' OR (p_status = 'unread' AND c.unread_count > 0)
        OR (p_status = 'snoozed' AND c.status = 'pending' AND c.snoozed_until IS NOT NULL) OR c.status = p_status)
      AND (p_queue = 'all' OR (p_queue = 'mine' AND c.assigned_agent_id = v_user)
        OR (p_queue = 'unassigned' AND c.assigned_agent_id IS NULL)
        OR (p_queue = 'team' AND c.assigned_agent_id <> v_user)
        OR (p_queue = 'ai' AND c.assigned_agent_id IS NULL AND NOT c.ai_autoreply_disabled AND c.status = 'open'))
      AND (NOT p_unreplied OR c.last_inbox_sender = 'customer')
      AND (p_tag_ids IS NULL OR c.contact_id IN (SELECT t.contact_id FROM public.contact_tags t WHERE t.tag_id = ANY (p_tag_ids)))
      AND (p_company IS NULL OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND btrim(k.company) = p_company))
      AND (v_like IS NULL OR c.last_message_text ILIKE v_like OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND (k.name ILIKE v_like OR k.phone ILIKE v_like)))
    ORDER BY c.last_message_at DESC NULLS LAST, c.id DESC LIMIT v_limit;
  END IF;
END;
$$;

-- Chats que cambiaron, o cuyo contacto o etiquetas nuevas cambiaron.
CREATE OR REPLACE FUNCTION public.inbox_changed(p_since timestamptz) RETURNS SETOF public.conversations
LANGUAGE sql STABLE ROWS 50 SET search_path = '' AS $$
  WITH me AS MATERIALIZED (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid()))
  SELECT c.* FROM public.conversations c
  WHERE c.account_id = (SELECT account_id FROM me) AND (
    c.updated_at >= p_since
    OR c.contact_id IN (SELECT k.id FROM public.contacts k
      WHERE k.account_id = (SELECT account_id FROM me) AND k.updated_at >= p_since)
    OR c.contact_id IN (SELECT t.contact_id FROM public.contact_tags t WHERE t.created_at >= p_since))
  ORDER BY c.updated_at DESC, c.id
  LIMIT 500;
$$;

-- Empresas de los contactos que tienen chat, para el filtro.
CREATE OR REPLACE FUNCTION public.inbox_companies() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(company ORDER BY company), '[]'::jsonb) FROM (
    SELECT DISTINCT btrim(k.company) AS company
    FROM public.contacts k JOIN public.conversations c ON c.contact_id = k.id
    WHERE k.account_id = (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid()))
      AND btrim(k.company) <> ''
    ORDER BY 1 LIMIT 1000
  ) named;
$$;

-- Etapa del negocio más reciente de cada contacto: { contacto: etapa }.
CREATE OR REPLACE FUNCTION public.contact_stages(p_contact_ids uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_object_agg(latest.contact_id, s.name), '{}'::jsonb) FROM (
    SELECT DISTINCT ON (d.contact_id) d.contact_id, d.stage_id
    FROM public.deals d
    WHERE d.account_id = (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid()))
      AND d.contact_id = ANY (p_contact_ids)
    ORDER BY d.contact_id, d.updated_at DESC, d.id
  ) latest JOIN public.pipeline_stages s ON s.id = latest.stage_id;
$$;

-- ------------------------------------------------------------
-- 4. Permisos de ejecución
-- ------------------------------------------------------------

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'report_scope()', 'currency_code(text)', 'dashboard_metrics()', 'dashboard_message_series(integer)',
    'dashboard_open_deals()', 'dashboard_response_time()', 'pipeline_summary(uuid)', 'pipeline_board(uuid, uuid, integer)',
    'campaign_report(timestamptz, timestamptz)', 'ai_usage_report(integer)', 'least_loaded_member(uuid)',
    'inbox_pulse(timestamptz)',
    'inbox_page(text, text, text, uuid[], text, boolean, boolean, timestamptz, uuid, integer)',
    'inbox_changed(timestamptz)', 'inbox_companies()', 'contact_stages(uuid[])'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END $$;

-- La usan las automatizaciones, desde el servidor.
REVOKE EXECUTE ON FUNCTION public.least_loaded_member(uuid) FROM authenticated;

INSERT INTO public.schema_release (version, bundle)
VALUES ('084', 'supabase/migrations/084_reports_and_inbox.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  085_data_lifecycle.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 085_data_lifecycle
--
--   1. Borrar la cuenta de acceso de una persona no borra datos de la
--      empresa: `user_id` pasa a ser un autor que puede faltar.
--   2. Al borrar una conversación quedan anotados sus archivos, para que el
--      servidor los quite de Storage, y se descarta lo pendiente de ella.
--   3. Al borrar un contacto se vacía lo que las cascadas no alcanzan.
--
-- Se aplica ANTES de desplegar. La aplicación anterior sigue funcionando y ya
-- deja menos rastro al borrar; los archivos esperan en la cola a la nueva.
-- Necesita la 078, la 079 y la 080. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Autoría (PRIV-002)
--
-- Se conserva la cascada en lo que es de la persona: perfil, presencia,
-- horario, avisos y dispositivos.
-- ------------------------------------------------------------

DO $$
DECLARE
  v_table text;
  v_name text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'contacts', 'contact_notes', 'tags', 'custom_fields', 'conversations', 'whatsapp_config',
    'message_templates', 'quick_replies', 'pipelines', 'deals', 'broadcasts', 'automations',
    'automation_logs', 'automation_pending_executions', 'flows', 'flow_runs'
  ] LOOP
    SELECT c.conname INTO v_name
      FROM pg_catalog.pg_constraint c
      JOIN pg_catalog.pg_attribute a ON a.attrelid = c.conrelid AND c.conkey = ARRAY[a.attnum]
      WHERE c.conrelid = format('public.%I', v_table)::regclass AND c.contype = 'f'
        AND c.confrelid = 'auth.users'::regclass AND a.attname = 'user_id' AND c.confdeltype <> 'n';
    CONTINUE WHEN v_name IS NULL;
    EXECUTE format(
      'ALTER TABLE public.%1$I ALTER COLUMN user_id DROP NOT NULL, DROP CONSTRAINT %2$I,
         ADD CONSTRAINT %2$I FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL',
      v_table, v_name);
    EXECUTE format('COMMENT ON COLUMN public.%I.user_id IS %L', v_table,
      'Quién creó la fila. Nulo si su cuenta ya no existe. La empresa es account_id.');
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 2. Conversaciones (PRIV-003)
-- ------------------------------------------------------------

-- Ruta dentro de `chat-media`, tal como va en la URL, si el archivo está en
-- la carpeta de la empresa.
CREATE OR REPLACE FUNCTION public.chat_media_path(p_url text, p_account uuid)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT path FROM (SELECT substring(p_url FROM '/chat-media/([^?#]+)') AS path) AS found
  WHERE starts_with(path, 'account-' || p_account || '/');
$$;

-- De esas rutas, las que ya no usa nadie en la empresa.
CREATE OR REPLACE FUNCTION public.unused_chat_media(p_account uuid, p_paths text[])
RETURNS SETOF text
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  WITH sent AS (
    SELECT DISTINCT public.chat_media_path(m.media_url, p_account) AS path
    FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE c.account_id = p_account AND m.media_url LIKE '%/chat-media/%'
  ), configured AS (
    SELECT header_media_url AS value FROM public.message_templates WHERE account_id = p_account
    UNION ALL
    SELECT header_media_url FROM public.broadcasts WHERE account_id = p_account
    UNION ALL
    SELECT concat(content_text, interactive_payload) FROM public.quick_replies WHERE account_id = p_account
    UNION ALL
    SELECT s.step_config::text FROM public.automation_steps s
      JOIN public.automations a ON a.id = s.automation_id WHERE a.account_id = p_account
    UNION ALL
    SELECT n.config::text FROM public.flow_nodes n
      JOIN public.flows f ON f.id = n.flow_id WHERE f.account_id = p_account
    UNION ALL
    -- Enviado a otra persona y todavía sin guardar.
    SELECT payload ->> 'media_url' FROM public.background_jobs
      WHERE account_id = p_account AND kind = 'message.save' AND status <> 'done'
  )
  SELECT p.path FROM unnest(p_paths) AS p(path)
  WHERE NOT EXISTS (SELECT 1 FROM sent WHERE sent.path = p.path)
    AND NOT EXISTS (SELECT 1 FROM configured WHERE strpos(configured.value, p.path) > 0);
$$;

CREATE OR REPLACE FUNCTION public.release_conversation_data()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Si se borra la empresa entera, su cola se va con ella.
  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = OLD.account_id) THEN RETURN OLD; END IF;

  DELETE FROM public.background_jobs
    WHERE account_id = OLD.account_id AND status <> 'done' AND strpos(payload::text, OLD.id::text) > 0;

  INSERT INTO public.background_jobs (account_id, kind, payload)
  SELECT OLD.account_id, 'storage.delete', jsonb_build_object('paths', jsonb_agg(path))
  FROM (
    SELECT path, (row_number() OVER (ORDER BY path) - 1) / 100 AS batch
    FROM (
      SELECT DISTINCT public.chat_media_path(media_url, OLD.account_id) AS path
      FROM public.messages WHERE conversation_id = OLD.id AND media_url IS NOT NULL
    ) AS files
    WHERE path IS NOT NULL
  ) AS batches
  GROUP BY batch;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE TRIGGER release_conversation_data
  BEFORE DELETE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.release_conversation_data();

-- ------------------------------------------------------------
-- 3. Contactos (PRIV-003)
-- ------------------------------------------------------------

-- El contenido de un trabajo sin lo que trae de una persona, conocida por su
-- teléfono o su identificador de WhatsApp. NULL si no era de nadie más.
CREATE OR REPLACE FUNCTION public.without_person(p_value jsonb, p_ids text[])
RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_key text;
  v_item jsonb;
  v_rest jsonb;
  v_result jsonb;
BEGIN
  CASE jsonb_typeof(p_value)
  WHEN 'array' THEN
    v_result := '[]'::jsonb;
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_value) LOOP
      v_rest := public.without_person(v_item, p_ids);
      IF v_rest IS NOT NULL THEN v_result := v_result || jsonb_build_array(v_rest); END IF;
    END LOOP;
  WHEN 'object' THEN
    v_result := '{}'::jsonb;
    FOR v_key, v_item IN SELECT key, value FROM jsonb_each(p_value) LOOP
      IF v_key IN ('from', 'to', 'wa_id', 'recipient_id', 'from_user_id', 'user_id', 'recipient_user_id', 'previous_user_id') AND v_item #>> '{}' = ANY (p_ids) THEN
        RETURN NULL;
      END IF;
      v_rest := public.without_person(v_item, p_ids);
      IF v_rest IS NOT NULL THEN
        v_result := v_result || jsonb_build_object(v_key, v_rest);
      ELSIF v_key IN ('message', 'status') THEN
        RETURN NULL;
      END IF;
    END LOOP;
  ELSE
    v_result := p_value;
  END CASE;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.clear_contact_traces()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text := nullif(OLD.phone_normalized, '');
  v_ids text[];
  v_job record;
  v_rest jsonb;
  v_text text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = OLD.account_id) THEN RETURN OLD; END IF;

  -- Al unir dos fichas, el número sigue siendo de la que queda.
  IF EXISTS (
    SELECT 1 FROM public.contacts
    WHERE account_id = OLD.account_id AND phone_normalized = v_phone AND id <> OLD.id
  ) THEN v_phone := NULL; END IF;
  -- `wa_user_id`: quien escribe sin mostrar su número. La columna puede no estar.
  v_ids := array_remove(ARRAY[v_phone, nullif(to_jsonb(OLD) ->> 'wa_user_id', '')], NULL);

  DELETE FROM public.notifications WHERE contact_id = OLD.id;

  -- Campañas. Primero la campaña y después la persona, como quien envía.
  PERFORM 1 FROM public.broadcasts
    WHERE id IN (SELECT broadcast_id FROM public.broadcast_recipients WHERE contact_id = OLD.id AND status = 'pending')
    ORDER BY id FOR NO KEY UPDATE;
  UPDATE public.broadcast_recipients
    SET send_params = NULL,
        outcome_code = CASE WHEN status = 'pending' THEN 'contact_deleted' ELSE outcome_code END,
        status = CASE WHEN status = 'pending' THEN 'skipped' ELSE status END
    WHERE contact_id = OLD.id AND (send_params IS NOT NULL OR status = 'pending');

  -- Bajas: se queda solo el número, que es lo que impide volver a escribirle.
  IF v_phone IS NOT NULL THEN
    INSERT INTO public.broadcast_opt_outs (account_id, phone_normalized, source, created_by, created_at)
      SELECT OLD.account_id, v_phone, source, created_by, created_at
      FROM public.broadcast_opt_outs
      WHERE account_id = OLD.account_id AND contact_id = OLD.id AND revoked_at IS NULL
      LIMIT 1
      ON CONFLICT DO NOTHING;
  END IF;
  DELETE FROM public.broadcast_opt_outs
    WHERE account_id = OLD.account_id AND contact_id = OLD.id
      AND (phone_normalized IS NULL OR revoked_at IS NOT NULL);

  -- Negocios: quedan importe, etapa y fechas.
  UPDATE public.deals SET notes = NULL WHERE contact_id = OLD.id AND notes IS NOT NULL;
  FOR v_text IN
    -- Lo más largo primero: «+51 999» antes que «999».
    SELECT btrim(value) FROM unnest(ARRAY[
      OLD.name, OLD.email, OLD.phone, '+' || OLD.phone_normalized, OLD.phone_normalized
    ]) AS value
    WHERE char_length(btrim(value)) >= 3 ORDER BY char_length(value) DESC
  LOOP
    UPDATE public.deals
      SET title = regexp_replace(title,
        '(?<!\w)' || regexp_replace(v_text, '([^[:alnum:][:space:]])', '\\\1', 'g') || '(?!\w)',
        '[contacto eliminado]', 'gi')
      WHERE contact_id = OLD.id AND strpos(lower(title), lower(v_text)) > 0;
  END LOOP;

  DELETE FROM public.whatsapp_call_grants WHERE account_id = OLD.account_id AND recipient = v_phone;

  -- Trabajos: los que hablan de su ficha y los que traen lo que entregó Meta.
  DELETE FROM public.background_jobs
    WHERE account_id = OLD.account_id AND status <> 'done' AND strpos(payload::text, OLD.id::text) > 0;
  FOR v_job IN
    SELECT id, kind, payload FROM public.background_jobs
    WHERE account_id = OLD.account_id AND status <> 'done' AND kind LIKE 'whatsapp.%'
      AND EXISTS (SELECT 1 FROM unnest(v_ids) AS person WHERE strpos(payload::text, person) > 0)
    FOR UPDATE
  LOOP
    v_rest := public.without_person(v_job.payload, v_ids);
    CONTINUE WHEN v_rest = v_job.payload;
    IF v_rest IS NULL OR v_rest = '[]'::jsonb OR v_job.kind NOT IN ('whatsapp.delivery', 'whatsapp.status') THEN
      DELETE FROM public.background_jobs WHERE id = v_job.id;
    ELSE
      UPDATE public.background_jobs SET payload = v_rest WHERE id = v_job.id;
    END IF;
  END LOOP;
  -- La fila terminada se queda: impide guardar otra vez el mismo mensaje.
  UPDATE public.background_jobs SET order_key = NULL
    WHERE account_id = OLD.account_id AND status = 'done' AND order_key = ANY (v_ids);
  RETURN OLD;
END;
$$;

CREATE OR REPLACE TRIGGER clear_contact_traces
  BEFORE DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.clear_contact_traces();

-- ------------------------------------------------------------
-- Permisos: solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.chat_media_path(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.unused_chat_media(uuid, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.without_person(jsonb, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_conversation_data() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clear_contact_traces() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_media_path(text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.unused_chat_media(uuid, text[]) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('085', 'supabase/migrations/085_data_lifecycle.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  086_whatsapp_user_id.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 086_whatsapp_user_id
--
-- Un cliente con nombre de usuario de WhatsApp puede escribir sin mostrar su
-- número. Meta lo identifica entonces por un id propio de cada empresa
-- («PE.1349…»), que también sirve para contestarle:
--
--   1. `contacts.wa_user_id` guarda ese id. Dentro de una empresa es de un
--      solo contacto. `phone` sigue siendo obligatorio y vale ’’ sin número.
--   2. `contacts.wa_phone` guarda el número que Meta mandó junto con ese id.
--      Solo a ese número se le contesta: uno anotado a mano en la ficha de
--      quien oculta el suyo puede ser de otra persona.
--   3. `link_whatsapp_user` lo pasa al contacto que tiene el número cuando
--      Meta manda los dos juntos. Si la persona ya tenía otro chat, no se
--      fusionan: el otro contacto apunta al que sigue en uso y su baja de
--      campañas se copia. Si Meta avisa de que la persona cambió de número, el
--      anterior se retira de la ficha y queda en una nota.
--
-- Va antes del despliegue: solo añade columnas vacías y una función, y la
-- aplicación desplegada hoy no las usa. Idempotente. En una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS wa_user_id text,
  ADD COLUMN IF NOT EXISTS wa_phone text,
  ADD COLUMN IF NOT EXISTS continues_in_contact_id uuid;

ALTER TABLE public.contacts DROP CONSTRAINT IF EXISTS contacts_wa_user_id_check;
ALTER TABLE public.contacts ADD CONSTRAINT contacts_wa_user_id_check
  CHECK (wa_user_id <> '' AND char_length(wa_user_id) <= 200);

-- Con la empresa en la clave, un contacto solo puede apuntar a otro de la suya.
ALTER TABLE public.contacts DROP CONSTRAINT IF EXISTS contacts_continues_in_fkey;
ALTER TABLE public.contacts ADD CONSTRAINT contacts_continues_in_fkey
  FOREIGN KEY (continues_in_contact_id, account_id) REFERENCES public.contacts (id, account_id)
  ON DELETE SET NULL (continues_in_contact_id);

COMMENT ON COLUMN public.contacts.wa_user_id IS
  'Id de la persona en WhatsApp para esta empresa. Lo asigna Meta; permite reconocerla y contestarle sin su número.';
COMMENT ON COLUMN public.contacts.wa_phone IS
  'Número, solo dígitos, que Meta mandó junto con `wa_user_id`. Mientras no coincida con `phone`, se contesta al id.';
COMMENT ON COLUMN public.contacts.continues_in_contact_id IS
  'Es la misma persona que este otro contacto, y sus mensajes nuevos llegan allí.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_account_wa_user
  ON public.contacts (account_id, wa_user_id) WHERE wa_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_contacts_continues_in
  ON public.contacts (continues_in_contact_id) WHERE continues_in_contact_id IS NOT NULL;

-- Retira de una ficha un número que ya no es de esa persona. Queda en una nota
-- del equipo, porque pudo anotarlo alguien a mano.
CREATE OR REPLACE FUNCTION public.release_contact_phone(p_account uuid, p_contact uuid, p_note text)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  WITH released AS (
    SELECT id, phone FROM public.contacts
      WHERE id = p_contact AND account_id = p_account AND phone_normalized <> '' FOR NO KEY UPDATE
  ), noted AS (
    INSERT INTO public.contact_notes (account_id, contact_id, note_text)
      SELECT p_account, id, p_note || ' ' || phone FROM released
  )
  UPDATE public.contacts c SET phone = '', wa_phone = NULL, updated_at = now()
    FROM released WHERE c.id = released.id;
$$;
REVOKE ALL ON FUNCTION public.release_contact_phone(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_contact_phone(uuid, uuid, text) TO service_role;

-- `p_alias`: el contacto que se creó para ese id antes de que existiera la
-- columna; NULL si no hace falta buscarlo. `p_phone`: el número que Meta manda
-- con el id, solo dígitos; NULL si no manda ninguno. `p_previous`: el id al que
-- sustituye, cuando Meta avisa de que la persona cambió de número. Devuelve los
-- contactos que dejan de recibir los mensajes de esta persona.
CREATE OR REPLACE FUNCTION public.link_whatsapp_user(
  p_account uuid, p_contact uuid, p_wa_user_id text, p_alias uuid DEFAULT NULL,
  p_phone text DEFAULT NULL, p_previous text DEFAULT NULL
) RETURNS SETOF uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_other uuid;
  v_contact public.contacts;
BEGIN
  -- Siempre en el mismo orden: dos mensajes a la vez esperan, no se bloquean.
  PERFORM 1 FROM public.contacts
    WHERE account_id = p_account AND (id IN (p_contact, p_alias) OR wa_user_id IN (p_wa_user_id, p_previous))
    ORDER BY id FOR NO KEY UPDATE;

  -- El número que Meta mandaba con el id anterior puede ser ya de otra persona.
  PERFORM public.release_contact_phone(p_account, id, 'Cambió de número. El anterior era')
    FROM public.contacts
    WHERE account_id = p_account AND wa_user_id = p_previous
      AND wa_phone = phone_normalized AND phone_normalized IS DISTINCT FROM p_phone;

  SELECT * INTO v_contact FROM public.contacts WHERE id = p_contact AND account_id = p_account;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Contact not found' USING ERRCODE = 'P0002';
  END IF;

  FOR v_other IN
    UPDATE public.contacts SET wa_user_id = NULL, wa_phone = NULL, continues_in_contact_id = p_contact
      WHERE account_id = p_account AND id <> p_contact
        AND (wa_user_id IN (p_wa_user_id, p_previous)
          OR (id = p_alias AND wa_user_id IS NULL AND phone_normalized = '' AND continues_in_contact_id IS NULL))
      RETURNING id
  LOOP
    PERFORM public.set_broadcast_opt_out(p_account, p_contact, true, o.source, o.created_by)
      FROM public.broadcast_opt_outs o
      WHERE o.account_id = p_account AND o.contact_id = v_other AND o.revoked_at IS NULL;
    RETURN NEXT v_other;
  END LOOP;

  IF p_phone IS NOT NULL AND v_contact.phone_normalized <> p_phone THEN
    PERFORM public.release_contact_phone(p_account, p_contact, 'WhatsApp indica otro número. El anotado era');
    UPDATE public.contacts SET phone = p_phone WHERE id = p_contact AND account_id = p_account;
  END IF;
  UPDATE public.contacts SET
      wa_user_id = p_wa_user_id,
      wa_phone = CASE WHEN p_phone IS NULL AND wa_user_id = p_wa_user_id THEN wa_phone ELSE p_phone END,
      continues_in_contact_id = NULL
    WHERE id = p_contact AND account_id = p_account;
END;
$$;
REVOKE ALL ON FUNCTION public.link_whatsapp_user(uuid, uuid, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.link_whatsapp_user(uuid, uuid, text, uuid, text, text) TO service_role;

INSERT INTO public.schema_release (version, bundle)
VALUES ('086', 'supabase/migrations/086_whatsapp_user_id.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  087_conversation_ads.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 087_conversation_ads
--
-- El anuncio del que viene el cliente, dentro del chat.
--
--   1. `conversation_ads`: lo que enseña la tarjeta de cada anuncio. Es
--      contexto interno, y lo lee quien puede leer la conversación.
--      `attribution_events` sigue pidiendo `contacts.read`.
--   2. Se rellena sola al guardar un origen de Meta, venga de la aplicación
--      que venga. Si trae imagen, deja el trabajo de copiarla: Meta no dice
--      cuánto dura su dirección.
--   3. Al borrarse la tarjeta, queda anotado que hay que borrar esa copia.
--   4. `attribution_events` recuerda si el origen llegó en un aviso de álbum,
--      que no es un mensaje, y si ese aviso abrió la ficha del cliente.
--
-- Los orígenes ya guardados tienen su tarjeta, sin imagen: no se pide nada a
-- Meta.
--
-- Se aplica ANTES de desplegar; la aplicación anterior sigue igual. Necesita
-- la 078 y la 085. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.attribution_events
  ADD COLUMN IF NOT EXISTS album_notice boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS opened_contact boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.attribution_events.album_notice IS
  'El origen llegó en el aviso de un álbum: `wamid` no es de ningún mensaje del chat.';
COMMENT ON COLUMN public.attribution_events.opened_contact IS
  'Ese aviso creó la ficha: el primer mensaje que llegue después es el de un contacto nuevo.';

-- ------------------------------------------------------------
-- 1. Tarjetas
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.conversation_ads (
  id uuid PRIMARY KEY REFERENCES public.attribution_events(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  wamid text NOT NULL,
  album boolean NOT NULL DEFAULT false,
  is_post boolean NOT NULL DEFAULT false,
  is_video boolean NOT NULL DEFAULT false,
  reference text,
  headline text,
  body text,
  source_url text CHECK (source_url ~* '^https://'),
  image_path text,
  occurred_at timestamptz NOT NULL
);

COMMENT ON TABLE public.conversation_ads IS
  'Anuncio de Meta que trajo cada mensaje. Solo para el equipo. Lo escribe el servidor.';
COMMENT ON COLUMN public.conversation_ads.album IS
  '`wamid` es el de un aviso de álbum: la tarjeta va en la primera foto que le sigue.';
COMMENT ON COLUMN public.conversation_ads.image_path IS
  'Copia de la imagen en `chat-media`. Nulo si no hay o todavía no se copió.';

CREATE INDEX IF NOT EXISTS idx_conversation_ads_conversation
  ON public.conversation_ads (conversation_id);
CREATE INDEX IF NOT EXISTS idx_conversation_ads_account
  ON public.conversation_ads (account_id);

ALTER TABLE public.conversation_ads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.conversation_ads FROM anon, authenticated;
GRANT SELECT ON public.conversation_ads TO authenticated;
GRANT ALL ON public.conversation_ads TO service_role;

DROP POLICY IF EXISTS conversation_ads_select ON public.conversation_ads;
CREATE POLICY conversation_ads_select ON public.conversation_ads FOR SELECT TO authenticated
  USING (account_id = (SELECT public.permitted_account('conversations.read')));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime')
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'conversation_ads')
  THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.conversation_ads;
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 2. Cada origen de Meta deja su tarjeta
-- ------------------------------------------------------------

-- Devuelve si la creó. Un enlace propio o un origen puesto a mano no la tienen.
CREATE OR REPLACE FUNCTION public.record_conversation_ad(p_event public.attribution_events, p_album boolean)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF p_event.conversation_id IS NULL OR p_event.wamid IS NULL
    OR btrim(concat(p_event.raw ->> 'source_id', p_event.raw ->> 'ctwa_clid')) = ''
  THEN RETURN false; END IF;

  INSERT INTO public.conversation_ads (id, account_id, conversation_id, wamid, album, is_post, is_video,
    reference, headline, body, source_url, occurred_at)
  SELECT p_event.id, p_event.account_id, p_event.conversation_id, p_event.wamid, p_album,
    coalesce(lower(btrim(p_event.raw ->> 'source_type')) = 'post', false),
    coalesce(lower(btrim(p_event.raw ->> 'media_type')) = 'video', false),
    nullif(left(btrim(p_event.raw ->> 'source_id'), 200), ''),
    nullif(left(btrim(p_event.raw ->> 'headline'), 300), ''),
    nullif(left(btrim(p_event.raw ->> 'body'), 1000), ''),
    (SELECT url FROM (SELECT btrim(p_event.raw ->> 'source_url') AS url) AS link
      WHERE url ~* '^https://' AND char_length(url) <= 2000),
    p_event.occurred_at
  ON CONFLICT (id) DO NOTHING;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.attribution_event_ad()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.record_conversation_ad(NEW, NEW.album_notice)
    AND (btrim(NEW.raw ->> 'image_url') ~* '^https://' OR btrim(NEW.raw ->> 'thumbnail_url') ~* '^https://')
  THEN
    -- Con la conversación, para que al borrarla se descarte (085).
    INSERT INTO public.background_jobs (account_id, kind, payload, dedupe_key)
      VALUES (NEW.account_id, 'attribution.image',
        jsonb_build_object('ad', NEW.id, 'conversation', NEW.conversation_id), NEW.id::text)
      ON CONFLICT (account_id, kind, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER attribution_event_ad
  AFTER INSERT ON public.attribution_events
  FOR EACH ROW EXECUTE FUNCTION public.attribution_event_ad();

-- ------------------------------------------------------------
-- 3. La copia se borra con la tarjeta
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.release_conversation_ad()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Aunque `image_path` sea nulo: la copia pudo subirse y no quedar anotada, y
  -- borrar un archivo que no existe no es un error. Si se borra la empresa
  -- entera, su cola se va con ella.
  INSERT INTO public.background_jobs (account_id, kind, payload)
    SELECT id, 'storage.delete',
      jsonb_build_object('paths', jsonb_build_array('account-' || OLD.account_id || '/ads/' || OLD.id))
    FROM public.accounts WHERE id = OLD.account_id;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER release_conversation_ad
  AFTER DELETE ON public.conversation_ads
  FOR EACH ROW EXECUTE FUNCTION public.release_conversation_ad();

-- ------------------------------------------------------------
-- 4. Los que ya estaban guardados
-- ------------------------------------------------------------

-- Sin un mensaje con ese id, lo trajo el aviso de un álbum.
SELECT count(public.record_conversation_ad(e, NOT EXISTS (
    SELECT 1 FROM public.messages m WHERE m.conversation_id = e.conversation_id AND m.message_id = e.wamid)))
  FROM public.attribution_events e
  WHERE e.conversation_id IS NOT NULL AND e.wamid IS NOT NULL AND e.raw IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.conversation_ads a WHERE a.id = e.id);

-- ------------------------------------------------------------
-- Permisos: solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.record_conversation_ad(public.attribution_events, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.attribution_event_ad() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_conversation_ad() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('087', 'supabase/migrations/087_conversation_ads.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  088_ai_notes_on_request.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 088_ai_notes_on_request
--
-- El botón «Generar notas»: pone al día de una vez las notas de IA que faltan o
-- que se quedaron atrás.
--
--   1. `ai_summary_jobs` recuerda qué notas pidió una persona. Sigue habiendo
--      un solo trabajo por chat, lo pida quien lo pida.
--   2. `ai_summary_runs`: cómo va la última petición de cada empresa.
--   3. Contar lo pendiente, empezar, detener y dar por fallida una nota.
--   4. En cada empresa, lo pedido a mano va detrás de sus resúmenes automáticos.
--      Entre empresas la cola sigue por turnos, como hasta ahora. La instalación
--      anterior no toma lo pedido solo a mano.
--   5. Una petición larga no cuenta como cola atascada en los avisos.
--
-- Los resúmenes automáticos no cambian. Sin pulsar el botón, nada cambia.
--
-- Se aplica ANTES de desplegar; la aplicación anterior sigue igual. Necesita
-- la 076 y la 081. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Quién pidió cada nota
-- ------------------------------------------------------------

-- `manual_version = request_version` es «solo la pidió una persona»: cuando la
-- pide también la tarea automática, `request_version` sube y deja de serlo.
ALTER TABLE public.ai_summary_jobs
  ADD COLUMN IF NOT EXISTS manual_version bigint,
  ADD COLUMN IF NOT EXISTS manual_failures integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.ai_summary_jobs.manual_version IS
  'Nulo: no la pidió nadie a mano. Igual a `request_version`: solo a mano. Otro valor: también la tarea automática.';

-- ------------------------------------------------------------
-- 2. La última petición de cada empresa
-- ------------------------------------------------------------

-- Lo que falta se cuenta en la cola. Solo recuentos: ningún dato de clientes.
CREATE TABLE IF NOT EXISTS public.ai_summary_runs (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  stopped_at timestamptz,
  done integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  cancelled integer NOT NULL DEFAULT 0,
  failing_since timestamptz,
  failures_in_a_row integer NOT NULL DEFAULT 0,
  last_error text
);

COMMENT ON TABLE public.ai_summary_runs IS
  'Última vez que una empresa pidió generar sus notas. La lee y la escribe el servidor.';
COMMENT ON COLUMN public.ai_summary_runs.failing_since IS
  'Primer fallo desde la última nota hecha. Nulo si la última salió bien.';

ALTER TABLE public.ai_summary_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_summary_runs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ai_summary_runs TO service_role;

-- Un trabajo se borra al terminar. Si era de una petición, cuenta: hecha si su
-- nota quedó al día, fallida si se descartó. Un chat borrado no es ninguna de
-- las dos. Vale también para la versión anterior de la aplicación.
CREATE OR REPLACE FUNCTION public.count_manual_ai_summary()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.ai_summary_runs r
  SET done = r.done + result.ok::integer,
      failed = r.failed + (NOT result.ok)::integer,
      failing_since = CASE WHEN result.ok THEN NULL ELSE r.failing_since END,
      failures_in_a_row = CASE WHEN result.ok THEN 0 ELSE r.failures_in_a_row END
  FROM (
    SELECT run.account_id,
      coalesce(note.source_version = v.version OR note.updated_at >= run.started_at, false) AS ok
    FROM public.conversations c
    JOIN public.ai_summary_runs run ON run.account_id = c.account_id
    LEFT JOIN public.ai_summary_content_versions v ON v.conversation_id = c.id
    LEFT JOIN public.ai_conversation_summaries note ON note.conversation_id = c.id
    WHERE c.id = OLD.conversation_id
  ) result
  WHERE r.account_id = result.account_id;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER count_manual_ai_summary
  AFTER DELETE ON public.ai_summary_jobs
  FOR EACH ROW WHEN (OLD.manual_version IS NOT NULL)
  EXECUTE FUNCTION public.count_manual_ai_summary();

-- Cuando la tarea automática pide una que ya estaba pedida a mano, para ella
-- empieza a esperar ahora: la hora del botón la haría pasar por atascada.
CREATE OR REPLACE FUNCTION public.join_manual_ai_summary()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.available_at := greatest(NEW.available_at, now());
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER join_manual_ai_summary
  BEFORE UPDATE ON public.ai_summary_jobs
  FOR EACH ROW WHEN (OLD.manual_version = OLD.request_version AND NEW.request_version > OLD.request_version)
  EXECUTE FUNCTION public.join_manual_ai_summary();

-- ------------------------------------------------------------
-- 3. Contar, empezar, detener y fallar
-- ------------------------------------------------------------

-- El mismo filtro que la pasada diaria, sin los chats que se quedaron sin
-- mensajes: de esos no hay nada que resumir.
CREATE OR REPLACE FUNCTION public.ai_summary_backlog(p_account uuid, p_since timestamptz)
RETURNS TABLE (conversation_id uuid, has_note boolean)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT c.id, note.conversation_id IS NOT NULL
  FROM public.conversations c
  JOIN public.ai_summary_content_versions v ON v.conversation_id = c.id
  LEFT JOIN public.ai_conversation_summaries note ON note.conversation_id = c.id
  WHERE c.account_id = p_account
    AND (p_since IS NULL OR c.last_message_at >= p_since)
    AND note.source_version IS DISTINCT FROM v.version
    AND EXISTS (SELECT 1 FROM public.messages m WHERE m.conversation_id = c.id);
$$;

-- Cuántas notas faltan y cómo va la petición. `ahead` son las que la cola hará
-- antes que las de esta empresa: sus automáticas y, por turnos, las de otras.
CREATE OR REPLACE FUNCTION public.ai_summary_run_status(p_account uuid, p_since timestamptz)
RETURNS TABLE (
  missing integer, outdated integer, pending integer, ahead integer,
  started_at timestamptz, stopped_at timestamptz,
  done integer, failed integer, cancelled integer, last_error text
)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH backlog AS (
    SELECT count(*) FILTER (WHERE NOT b.has_note)::integer AS missing,
      count(*) FILTER (WHERE b.has_note)::integer AS outdated
    FROM public.ai_summary_backlog(p_account, p_since) b
  ), queue AS (
    SELECT c.account_id, count(*)::integer AS total, count(j.manual_version)::integer AS manual
    FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    GROUP BY c.account_id
  ), own AS (
    SELECT coalesce(sum(q.manual), 0)::integer AS manual, coalesce(sum(q.total - q.manual), 0)::integer AS automatic
    FROM queue q WHERE q.account_id = p_account
  )
  SELECT b.missing, b.outdated, o.manual,
    (o.automatic + (
      SELECT coalesce(sum(least(q.total, CASE WHEN o.manual > 0 THEN o.manual ELSE b.missing + b.outdated END)), 0)
      FROM queue q WHERE q.account_id <> p_account
    ))::integer,
    r.started_at, r.stopped_at, r.done, r.failed, r.cancelled, r.last_error
  FROM backlog b CROSS JOIN own o
  LEFT JOIN public.ai_summary_runs r ON r.account_id = p_account;
$$;

-- Devuelve cuántas notas pidió; nulo si ya hay una petición en marcha. Dos a la
-- vez esperan turno y la segunda encuentra la primera.
CREATE OR REPLACE FUNCTION public.start_ai_summary_run(p_account uuid, p_since timestamptz)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  requested integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ai_summary_run:' || p_account, 0));
  IF EXISTS (
    SELECT 1 FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    WHERE c.account_id = p_account AND j.manual_version IS NOT NULL
  ) THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.ai_summary_jobs AS jobs (conversation_id, manual_version)
  SELECT b.conversation_id, 1 FROM public.ai_summary_backlog(p_account, p_since) b
  ORDER BY b.conversation_id
  -- Ya estaba en la cola. La versión sube por si se está descartando ahora.
  ON CONFLICT (conversation_id) DO UPDATE
  SET request_version = jobs.request_version + 1,
      available_at = least(jobs.available_at, now()),
      -- Los intentos de antes alargarían hasta una hora el siguiente.
      attempts = 0,
      manual_version = 0,
      manual_failures = 0;
  GET DIAGNOSTICS requested = ROW_COUNT;

  IF requested > 0 THEN
    INSERT INTO public.ai_summary_runs (account_id) VALUES (p_account)
    ON CONFLICT (account_id) DO UPDATE
    SET started_at = now(), stopped_at = NULL, done = 0, failed = 0, cancelled = 0,
        failing_since = NULL, failures_in_a_row = 0, last_error = NULL;
  END IF;
  RETURN requested;
END;
$$;

-- Deja de pedir las que no han empezado y dice cuántas eran. Las que también
-- pidió la tarea automática siguen en la cola, ya solo como suyas.
CREATE OR REPLACE FUNCTION public.release_manual_ai_summaries(p_account uuid)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  released uuid[];
  only_manual uuid[];
BEGIN
  released := ARRAY(
    SELECT j.conversation_id
    FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    WHERE c.account_id = p_account AND j.manual_version IS NOT NULL
      AND (j.lease_until IS NULL OR j.lease_until <= now())
    ORDER BY j.conversation_id
    FOR UPDATE OF j
  );
  only_manual := ARRAY(
    SELECT j.conversation_id FROM public.ai_summary_jobs j
    WHERE j.conversation_id = ANY (released) AND j.manual_version = j.request_version
  );
  UPDATE public.ai_summary_jobs SET manual_version = NULL, manual_failures = 0
  WHERE conversation_id = ANY (released);
  DELETE FROM public.ai_summary_jobs WHERE conversation_id = ANY (only_manual);
  RETURN cardinality(released);
END;
$$;

CREATE OR REPLACE FUNCTION public.stop_ai_summary_run(p_account uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  released integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ai_summary_run:' || p_account, 0));
  released := public.release_manual_ai_summaries(p_account);
  UPDATE public.ai_summary_runs
  SET cancelled = cancelled + released, stopped_at = coalesce(stopped_at, now())
  WHERE account_id = p_account AND (released > 0 OR EXISTS (
    SELECT 1 FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    WHERE c.account_id = p_account AND j.manual_version IS NOT NULL
  ));
END;
$$;

-- Deja de esperar una nota que no salió. Si también la pidió la tarea automática
-- sigue en la cola como suya y devuelve falso.
CREATE OR REPLACE FUNCTION public.give_up_manual_ai_summary(p_conversation uuid)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  -- Primero la marca: así el borrado no vuelve a contarla.
  UPDATE public.ai_summary_jobs j SET manual_version = NULL, manual_failures = 0
  WHERE j.conversation_id = p_conversation AND j.manual_version <> j.request_version;
  IF FOUND THEN RETURN false; END IF;
  UPDATE public.ai_summary_jobs SET manual_version = NULL WHERE conversation_id = p_conversation;
  DELETE FROM public.ai_summary_jobs WHERE conversation_id = p_conversation;
  RETURN true;
END;
$$;

-- Un intento fallido. Con una nota automática no hace nada: esa se reintenta
-- como siempre. La pedida a mano se da por fallida al tercer intento, o antes
-- si repetir no sirve (`p_give_up`). Si falla todo (`p_close`, o diez minutos y
-- tres fallos seguidos sin que salga ninguna), se cierra la petición entera.
-- Devuelve si la nota salió de la cola: entonces no hay que reintentarla.
CREATE OR REPLACE FUNCTION public.fail_manual_ai_summary(
  target_conversation_id uuid, token uuid, p_code text, p_give_up boolean, p_close boolean
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  run public.ai_summary_runs%ROWTYPE;
  owner_account uuid;
  tries integer;
  lost integer := 0;
  closing boolean;
  gone boolean := false;
BEGIN
  UPDATE public.ai_summary_jobs j SET manual_failures = j.manual_failures + 1
  FROM public.conversations c
  WHERE j.conversation_id = target_conversation_id AND c.id = j.conversation_id
    AND j.lease_token = token AND j.lease_until > now() AND j.manual_version IS NOT NULL
  RETURNING c.account_id, j.manual_failures INTO owner_account, tries;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT r.* INTO run FROM public.ai_summary_runs r WHERE r.account_id = owner_account;
  closing := p_close OR coalesce(
    run.failing_since < now() - interval '10 minutes' AND run.failures_in_a_row >= 2, false);
  IF closing THEN
    lost := public.release_manual_ai_summaries(owner_account);
  END IF;
  IF closing OR p_give_up OR tries >= 3 OR run.stopped_at IS NOT NULL THEN
    lost := lost + 1;
    gone := public.give_up_manual_ai_summary(target_conversation_id);
  END IF;

  UPDATE public.ai_summary_runs r
  SET failed = r.failed + lost, last_error = p_code,
      failing_since = coalesce(r.failing_since, now()), failures_in_a_row = r.failures_in_a_row + 1
  WHERE r.account_id = owner_account;
  RETURN gone;
END;
$$;

-- Si el proceso se apagó a mitad de una nota, nadie anotó el fallo. Cuenta como
-- un intento, y si ya se había detenido la petición no se vuelve a empezar.
CREATE OR REPLACE FUNCTION public.expire_manual_ai_summaries()
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  interrupted record;
BEGIN
  FOR interrupted IN
    SELECT j.conversation_id, c.account_id, j.manual_failures + 1 AS tries, r.stopped_at
    FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    LEFT JOIN public.ai_summary_runs r ON r.account_id = c.account_id
    WHERE j.manual_version IS NOT NULL AND j.lease_until <= now()
    ORDER BY j.conversation_id
    FOR UPDATE OF j SKIP LOCKED
  LOOP
    IF interrupted.stopped_at IS NULL AND interrupted.tries < 3 THEN
      UPDATE public.ai_summary_jobs
      SET manual_failures = interrupted.tries, lease_token = NULL, lease_until = NULL
      WHERE conversation_id = interrupted.conversation_id;
      CONTINUE;
    END IF;
    PERFORM public.give_up_manual_ai_summary(interrupted.conversation_id);
    UPDATE public.ai_summary_runs r
    SET cancelled = r.cancelled + (r.stopped_at IS NOT NULL)::integer,
        failed = r.failed + (r.stopped_at IS NULL)::integer,
        last_error = CASE WHEN r.stopped_at IS NULL THEN 'summary_interrupted' ELSE r.last_error END
    WHERE r.account_id = interrupted.account_id;
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 4. Turnos de la cola
-- ------------------------------------------------------------

-- La usa la versión anterior de la aplicación, que descarta las notas si los
-- resúmenes automáticos están apagados: no toma las que solo se pidieron a mano.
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
      AND j.manual_version IS DISTINCT FROM j.request_version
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

-- Igual que en la 076, con lo pedido solo a mano detrás de lo automático: una
-- petición de cientos de chats no retrasa el resumen de uno que se cierra en la
-- misma empresa.
CREATE OR REPLACE FUNCTION public.claim_next_ai_summary_job(p_served uuid[])
RETURNS TABLE (
  conversation_id uuid, account_id uuid, request_version bigint, lease_token uuid, attempts integer
)
LANGUAGE plpgsql SET search_path = '' AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.expire_manual_ai_summaries();
  RETURN QUERY
  WITH due AS (
    SELECT j.conversation_id, c.account_id
    FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    WHERE j.available_at <= now() AND (j.lease_until IS NULL OR j.lease_until <= now())
    ORDER BY coalesce(cardinality(array_positions(p_served, c.account_id)), 0),
      j.manual_version IS NOT DISTINCT FROM j.request_version, j.available_at, j.conversation_id
    LIMIT 1
    FOR UPDATE OF j SKIP LOCKED
  )
  UPDATE public.ai_summary_jobs j
  SET lease_token = gen_random_uuid(),
      lease_until = now() + interval '5 minutes',
      attempts = j.attempts + 1
  FROM due
  WHERE j.conversation_id = due.conversation_id
  RETURNING j.conversation_id, due.account_id, j.request_version, j.lease_token, j.attempts;
END;
$$;

-- ------------------------------------------------------------
-- 5. Avisos: igual que en la 081, sin lo pedido solo a mano en `summaries_due`.
-- Si la tarea se detiene, lo dice su latido.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.operations_snapshot() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'now', now(),
    'schema', (SELECT coalesce(jsonb_agg(version ORDER BY version), '[]'::jsonb) FROM public.schema_release),
    'crons', (SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.name), '[]'::jsonb) FROM public.cron_heartbeats h),
    -- Misma pregunta que la fila «cierre de credenciales» de check-applied.sql.
    'compat_bridge_open',
      has_column_privilege('authenticated', 'public.ai_configs', 'api_key', 'SELECT')
      OR has_column_privilege('authenticated', 'public.ad_accounts', 'access_token_encrypted', 'SELECT')
      OR has_column_privilege('authenticated', 'public.call_sessions', 'offer_sdp', 'SELECT')
      OR EXISTS (SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname = 'public'
        AND tablename = 'whatsapp_config' AND policyname = 'whatsapp_config_select_compat'),
    'waits_due', (SELECT jsonb_build_object('count', count(*), 'oldest', min(run_at))
      FROM public.automation_pending_executions WHERE status = 'pending' AND run_at <= now()),
    'summaries_due', (SELECT jsonb_build_object('count', count(*), 'oldest', min(available_at))
      FROM public.ai_summary_jobs
      WHERE available_at <= now() AND manual_version IS DISTINCT FROM request_version)
  );
$$;

-- ------------------------------------------------------------
-- Permisos: solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.count_manual_ai_summary() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_summary_backlog(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_summary_run_status(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.start_ai_summary_run(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_manual_ai_summaries(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stop_ai_summary_run(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_manual_ai_summary(uuid, uuid, text, boolean, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.give_up_manual_ai_summary(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_manual_ai_summaries() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.join_manual_ai_summary() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_summary_backlog(uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.ai_summary_run_status(uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.start_ai_summary_run(uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_manual_ai_summaries(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.stop_ai_summary_run(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_manual_ai_summary(uuid, uuid, text, boolean, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.give_up_manual_ai_summary(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_manual_ai_summaries() TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('088', 'supabase/migrations/088_ai_notes_on_request.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  089_private_call_archive.sql
-- ############################################################

BEGIN;
SET LOCAL lock_timeout = '10s';

-- La copia de la llamada no depende de la vida de la ficha comercial.
CREATE TABLE IF NOT EXISTS public.call_transcript_archive (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  call_session_id uuid NOT NULL,
  live_session_id uuid REFERENCES public.call_sessions(id) ON DELETE SET NULL,
  contact_id uuid,
  conversation_id uuid,
  started_at timestamptz NOT NULL,
  duration_seconds integer,
  received_at timestamptz,
  state text NOT NULL CHECK (state IN ('available','partial','unavailable')),
  transcript_text text,
  original_json text CHECK (jsonb_typeof(original_json::jsonb) = 'object'),
  document_digest text,
  PRIMARY KEY (account_id, call_session_id)
);
ALTER TABLE public.call_transcript_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.call_transcript_archive FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, DELETE ON public.call_transcript_archive TO service_role;
CREATE INDEX IF NOT EXISTS call_archive_session ON public.call_transcript_archive(live_session_id);
CREATE INDEX IF NOT EXISTS call_archive_date ON public.call_transcript_archive(account_id, started_at, call_session_id);
CREATE INDEX IF NOT EXISTS call_archive_chat ON public.call_transcript_archive(account_id, conversation_id);

-- El disparador mueve el original al archivo en la misma transacción.
ALTER TABLE public.call_transcripts ADD COLUMN IF NOT EXISTS original_json text;
CREATE OR REPLACE FUNCTION public.archive_call_document() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.state = 'deleted' THEN
    DELETE FROM public.call_transcript_archive
      WHERE account_id = NEW.account_id AND call_session_id = NEW.call_session_id;
    NEW.original_json := NULL;
  ELSIF NEW.state IN ('available','partial','unavailable') AND
        (NEW.transcript_text IS NOT NULL OR NEW.original_json IS NOT NULL) THEN
    INSERT INTO public.call_transcript_archive
      (account_id, call_session_id, live_session_id, contact_id, conversation_id, started_at,
       duration_seconds, received_at, state, transcript_text, original_json, document_digest)
    SELECT s.account_id, s.id, s.id, s.contact_id, s.conversation_id, s.created_at,
           s.duration_seconds, NEW.received_at, NEW.state, NEW.transcript_text, NEW.original_json,
           CASE WHEN TG_OP = 'UPDATE' THEN OLD.media_digest ELSE NEW.media_digest END
      FROM public.call_sessions s
      WHERE s.account_id = NEW.account_id AND s.id = NEW.call_session_id
    ON CONFLICT (account_id, call_session_id) DO NOTHING;
    IF NOT EXISTS (SELECT FROM public.call_transcript_archive
      WHERE account_id = NEW.account_id AND call_session_id = NEW.call_session_id)
      THEN RAISE EXCEPTION 'No se encontró la sesión de la empresa'; END IF;
    IF NEW.original_json IS NOT NULL THEN
      NEW.transcript_text := NULL;
      NEW.summary_state := 'idle';
      NEW.summary_text := NULL;
    END IF;
    NEW.original_json := NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.archive_call_document() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.archive_call_document() TO service_role;
DROP TRIGGER IF EXISTS archive_call_document ON public.call_transcripts;
CREATE TRIGGER archive_call_document BEFORE INSERT OR UPDATE OF state, original_json ON public.call_transcripts
FOR EACH ROW EXECUTE FUNCTION public.archive_call_document();

UPDATE public.call_transcripts SET summary_state = 'idle' WHERE summary_state = 'pending';
INSERT INTO public.call_transcript_archive
  (account_id, call_session_id, live_session_id, contact_id, conversation_id, started_at,
   duration_seconds, received_at, state, transcript_text)
SELECT s.account_id, s.id, s.id, s.contact_id, s.conversation_id, s.created_at,
       s.duration_seconds, t.received_at, t.state, t.transcript_text
FROM public.call_transcripts t JOIN public.call_sessions s
  ON s.account_id = t.account_id AND s.id = t.call_session_id
WHERE t.state IN ('available','partial','unavailable') AND t.transcript_text IS NOT NULL
ON CONFLICT (account_id, call_session_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.erase_call_document(p_account uuid, p_session uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE public.call_transcripts SET state = 'deleted', transcript_text = NULL, summary_text = NULL,
    media_id = NULL, media_digest = NULL, summary_state = 'idle', deleted_at = now()
    WHERE account_id = p_account AND call_session_id = p_session AND state <> 'deleted';
  IF FOUND THEN RETURN true; END IF;
  DELETE FROM public.call_transcript_archive WHERE account_id = p_account AND call_session_id = p_session;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.erase_call_document(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.erase_call_document(uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.opt_in_call_transcription(p_account uuid, p_call uuid, p_contact uuid)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE consent public.call_transcription_consents;
BEGIN
  PERFORM 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.call_sessions s JOIN public.call_workspace_settings w
      ON w.account_id = s.account_id AND w.phone_number_id = s.phone_number_id
    WHERE s.id = p_call AND s.account_id = p_account AND s.contact_id = p_contact
      AND s.direction = 'USER_INITIATED' AND w.transcription_enabled AND NOT s.transcription_skipped AND s.status = 'claimed'
  ) THEN RETURN NULL; END IF;
  SELECT * INTO consent FROM public.call_transcription_consents
  WHERE account_id = p_account AND contact_id = p_contact
  ORDER BY recorded_at DESC, id DESC LIMIT 1;
  IF consent.granted IS NOT TRUE OR consent.valid_until <= now() THEN RETURN NULL; END IF;
  INSERT INTO public.call_transcripts(call_session_id, account_id, consent_id)
    VALUES (p_call, p_account, consent.id) ON CONFLICT DO NOTHING;
  RETURN consent.purpose;
END
$$;
REVOKE ALL ON FUNCTION public.opt_in_call_transcription(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.opt_in_call_transcription(uuid,uuid,uuid) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

-- ############################################################
-- ##  090_quick_reply_shortcuts.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 090_quick_reply_shortcuts
--
-- Atajo de las respuestas rápidas: se escribe `/saludo` en el chat.
--
--   1. `quick_replies.shortcut`: opcional, en minúsculas y sin espacios,
--      guardado sin la barra.
--   2. Un atajo no se repite dentro de una empresa.
--
-- Las respuestas que ya existen quedan sin atajo y siguen funcionando.
--
-- Se aplica ANTES de desplegar; la aplicación anterior sigue igual: ni lee
-- ni escribe la columna. Necesita la 035. Idempotente. Ejecutar en una
-- transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.quick_replies
  ADD COLUMN IF NOT EXISTS shortcut text;

COMMENT ON COLUMN public.quick_replies.shortcut IS
  'Atajo para insertarla desde el chat, sin la barra. Nulo: solo se encuentra por su nombre.';

-- El formato va en la base porque la tabla también se escribe con la sesión
-- de la persona. Con la intercalación C, a-z son solo las 26 letras sin tilde.
ALTER TABLE public.quick_replies
  DROP CONSTRAINT IF EXISTS quick_replies_shortcut_format;
ALTER TABLE public.quick_replies
  ADD CONSTRAINT quick_replies_shortcut_format
  CHECK (shortcut IS NULL OR shortcut COLLATE "C" ~ '^[a-z0-9][a-z0-9_-]{0,31}$');

-- Como solo se guardan minúsculas sin tildes, dos atajos que se diferencien
-- en mayúsculas o tildes llegan aquí siendo el mismo texto.
CREATE UNIQUE INDEX IF NOT EXISTS quick_replies_account_shortcut_key
  ON public.quick_replies (account_id, shortcut)
  WHERE shortcut IS NOT NULL;

-- ------------------------------------------------------------

-- Las altas de la API comprueban el límite y guardan en la misma transacción.
-- Dos peticiones de la misma empresa no pueden ocupar la última plaza a la vez.
CREATE OR REPLACE FUNCTION public.create_quick_reply(
  p_account uuid, p_user uuid, p_title text, p_kind text,
  p_content text DEFAULT NULL, p_payload jsonb DEFAULT NULL, p_shortcut text DEFAULT NULL
) RETURNS public.quick_replies
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_reply public.quick_replies;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('quick-replies:' || p_account::text, 0));
  IF (SELECT count(*) FROM public.quick_replies WHERE account_id = p_account) >= 300 THEN
    RAISE EXCEPTION 'quick_reply_limit' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.quick_replies (
    account_id, user_id, title, kind, content_text, interactive_payload, shortcut
  ) VALUES (p_account, p_user, p_title, p_kind, p_content, p_payload, p_shortcut)
  RETURNING * INTO v_reply;
  RETURN v_reply;
END;
$$;
REVOKE ALL ON FUNCTION public.create_quick_reply(uuid, uuid, text, text, text, jsonb, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_quick_reply(uuid, uuid, text, text, text, jsonb, text)
  TO service_role;

INSERT INTO public.schema_release (version, bundle)
VALUES ('090', 'supabase/migrations/090_quick_reply_shortcuts.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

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
-- ##  092_message_search.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 092_message_search
--
-- Buscar dentro de los mensajes, sin distinguir tildes ni mayúsculas.
--
--   1. Extensión pg_trgm.
--   2. message_search_text(): el texto tal como se compara.
--   3. Índice de trigramas sobre ese texto.
--   4. search_messages(): la búsqueda. Solo la ejecuta el servidor.
--
-- CUÁNDO: ANTES de desplegar. Solo añade: la aplicación anterior no llama a
-- nada de esto y sigue igual. Idempotente. Ejecutar en una transacción.
--
-- EN UNA INSTALACIÓN CON DATOS no pegar este archivo sin más (DB-006): crear
-- un índice impide escribir en la tabla mientras dura. Seguir antes
-- docs/deploy/message-search.md: extensión y función, índice con CONCURRENTLY
-- fuera de transacción, comprobar que quedó válido y, al final, este archivo,
-- que entonces encuentra el índice hecho. Si el índice falta y la tabla tiene
-- más de 50 000 mensajes, este archivo se detiene sin cambiar nada.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- Con un índice a medias, IF NOT EXISTS lo daría por bueno.
DO $$
DECLARE v_invalid text;
BEGIN
  SELECT string_agg(i.indexrelid::regclass::text, ', ') INTO v_invalid
  FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
  WHERE c.relnamespace = 'public'::regnamespace AND NOT i.indisvalid;
  IF v_invalid IS NOT NULL THEN
    RAISE EXCEPTION '092: índices a medias: %', v_invalid
      USING HINT = 'DROP INDEX CONCURRENTLY y crearlos otra vez (docs/deploy/message-search.md).';
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 1. Extensión
-- ------------------------------------------------------------

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

-- ------------------------------------------------------------
-- 2. El texto tal como se compara: forma NFC, minúsculas y sin tildes.
--    Cada letra se cambia por otra, de una en una: la posición de una
--    coincidencia es la misma que en el texto original.
--
--    NO CAMBIAR NUNCA EL CUERPO: el índice guarda su resultado. Otra regla
--    necesita otra función y otro índice.
--
--    Sin SET search_path a propósito: así el planificador la sustituye por
--    su expresión y no cuesta una llamada por fila. No lo necesita: todo lo
--    que nombra lleva su esquema o es sintaxis del sistema.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.message_search_text(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT pg_catalog.translate(
    pg_catalog.lower(normalize(p_text, NFC)),
    'áàâäãåéèêëíìîïóòôöõúùûüñçýÿ',
    'aaaaaaeeeeiiiiooooouuuuncyy');
$$;

-- A todos: quien escribe una fila de messages calcula el índice con sus
-- propios permisos. No lee ningún dato.
GRANT EXECUTE ON FUNCTION public.message_search_text(text) TO PUBLIC;

-- ------------------------------------------------------------
-- 3. Índice. En una base con datos ya existe (creado con CONCURRENTLY).
-- ------------------------------------------------------------

DO $$
DECLARE
  v_schema text;
  v_rows integer;
BEGIN
  IF to_regclass('public.idx_messages_search_trgm') IS NOT NULL THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_rows FROM (SELECT 1 FROM public.messages LIMIT 50001) sample;
  IF v_rows > 50000 THEN
    RAISE EXCEPTION '092: messages tiene datos y falta idx_messages_search_trgm'
      USING HINT = 'Crear antes el índice con CONCURRENTLY: docs/deploy/message-search.md.';
  END IF;
  SELECT n.nspname INTO STRICT v_schema
  FROM pg_catalog.pg_extension e JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname = 'pg_trgm';
  EXECUTE format(
    'CREATE INDEX idx_messages_search_trgm ON public.messages USING gin (public.message_search_text(content_text) %I.gin_trgm_ops)',
    v_schema);
END;
$$;

-- ------------------------------------------------------------
-- 4. La búsqueda
--
-- Devuelve los mensajes de la empresa cuyo texto contiene lo escrito, del
-- más reciente al más antiguo. Con p_conversation_id, solo los de ese chat.
--
--   - Solo responde si p_user_id pertenece a p_account_id y tiene
--     conversations.read: lo mismo que deja leer la bandeja.
--   - Nunca devuelve llamadas.
--   - Devuelve hasta p_limit + 1 filas: la que sobra solo dice que hay más.
--   - El cursor es (created_at, id) de la última fila recibida.
--   - Menos de 2 caracteres, o más de 100, no devuelve nada. Sin chat hacen
--     falta 3 letras o números seguidos: con menos el índice no sirve.
--   - Lo escrito es texto: % y _ se buscan tal cual.
--
-- La parte que busca se calcula aparte (MATERIALIZED): así el planificador
-- no intenta recorrer los mensajes por fecha hasta juntar una página, que
-- con un texto poco frecuente sería recorrerlos todos.
-- El plan se calcula con los valores de cada llamada (como inbox_page).
-- El tope de tiempo lo aplica PostgREST al llamarla.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.search_messages(
  p_account_id uuid,
  p_user_id uuid,
  p_query text,
  p_conversation_id uuid DEFAULT NULL,
  p_cursor_at timestamptz DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 30
) RETURNS TABLE (
  message_id uuid,
  conversation_id uuid,
  created_at timestamptz,
  sender_type text,
  content_type text,
  snippet text
)
LANGUAGE plpgsql STABLE ROWS 30
SET search_path = ''
SET plan_cache_mode = 'force_custom_plan'
SET statement_timeout = '5s'
AS $$
#variable_conflict use_column
DECLARE
  v_needle text := public.message_search_text(
    btrim(regexp_replace(coalesce(p_query, ''), '\s+', ' ', 'g')));
  v_like text;
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 200);
BEGIN
  IF p_account_id IS NULL OR p_user_id IS NULL
     OR NOT public.account_user_has_permission(p_account_id, p_user_id, 'conversations.read') THEN
    RETURN;
  END IF;
  IF char_length(v_needle) < 2 OR char_length(v_needle) > 100 THEN
    RETURN;
  END IF;
  IF p_conversation_id IS NULL
     AND (char_length(v_needle) < 3 OR v_needle !~ '[[:alnum:]]{3}') THEN
    RETURN;
  END IF;
  -- Mismo escape que inbox_page (084).
  v_like := '%' || regexp_replace(v_needle, '([\\%_])', '\\\1', 'g') || '%';

  RETURN QUERY
  WITH chosen AS (
    SELECT m.id, m.created_at
    FROM public.messages m
    JOIN public.conversations c ON c.id = m.conversation_id
    WHERE c.account_id = p_account_id
      AND (p_conversation_id IS NULL OR m.conversation_id = p_conversation_id)
      AND m.content_type <> 'call'
      AND m.created_at IS NOT NULL
      AND public.message_search_text(m.content_text) LIKE v_like
      AND (p_cursor_id IS NULL OR (m.created_at, m.id) < (p_cursor_at, p_cursor_id))
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT v_limit + 1
  )
  SELECT m.id, m.conversation_id, m.created_at, m.sender_type, m.content_type,
    CASE WHEN loc.pos > 41 THEN '…' ELSE '' END
      || regexp_replace(substr(m.content_text, greatest(loc.pos - 40, 1), 160), '\s+', ' ', 'g')
      || CASE WHEN greatest(loc.pos - 40, 1) + 160 <= char_length(m.content_text) THEN '…' ELSE '' END
  FROM chosen s
  JOIN public.messages m ON m.id = s.id
  CROSS JOIN LATERAL (
    SELECT position(v_needle IN public.message_search_text(m.content_text)) AS pos
  ) loc
  ORDER BY m.created_at DESC, m.id DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.search_messages(uuid, uuid, text, uuid, timestamptz, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_messages(uuid, uuid, text, uuid, timestamptz, uuid, integer)
  TO service_role;

-- Para que el planificador conozca el texto indexado desde el primer día.
ANALYZE public.messages;

INSERT INTO public.schema_release (version, bundle)
VALUES ('092', 'supabase/migrations/092_message_search.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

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
-- ##  095_quick_reply_attachments.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 095_quick_reply_attachments
--
-- Un archivo opcional en las respuestas rápidas de texto: catálogo, lista de
-- precios o foto. El texto de la respuesta pasa a ser su pie.
--
--   1. Cinco columnas `attachment_*` en `quick_replies`, todas o ninguna.
--   2. La ruta solo puede estar en la carpeta de la propia empresa dentro de
--      `chat-media`, sin subcarpetas.
--   3. `unused_chat_media` cuenta estos archivos como en uso.
--   4. `create_quick_reply` acepta el adjunto y lo guarda en la misma
--      inserción, dentro del tope de respuestas por empresa.
--
-- Se aplica ANTES de desplegar; la aplicación anterior sigue igual: no
-- escribe estas columnas. Necesita la 035 y la 085. Idempotente. Ejecutar en
-- una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Columnas
-- ------------------------------------------------------------

ALTER TABLE public.quick_replies
  ADD COLUMN IF NOT EXISTS attachment_path text,
  ADD COLUMN IF NOT EXISTS attachment_kind text,
  ADD COLUMN IF NOT EXISTS attachment_filename text,
  ADD COLUMN IF NOT EXISTS attachment_mime text,
  ADD COLUMN IF NOT EXISTS attachment_size integer;

COMMENT ON COLUMN public.quick_replies.attachment_path IS
  'Objeto de `chat-media` que acompaña a la respuesta: account-<empresa>/<archivo>. Nulo: sin adjunto.';
COMMENT ON COLUMN public.quick_replies.attachment_kind IS
  'Cómo se envía: image, video o document.';
COMMENT ON COLUMN public.quick_replies.attachment_filename IS
  'Nombre que ve quien lo recibe, tal como lo subió el equipo.';
COMMENT ON COLUMN public.quick_replies.attachment_mime IS
  'Tipo del archivo, leído de Storage al guardar.';
COMMENT ON COLUMN public.quick_replies.attachment_size IS
  'Tamaño en bytes, leído de Storage al guardar.';

-- ------------------------------------------------------------
-- 2. Reglas
-- ------------------------------------------------------------

ALTER TABLE public.quick_replies
  DROP CONSTRAINT IF EXISTS quick_replies_attachment_complete,
  DROP CONSTRAINT IF EXISTS quick_replies_attachment_kind,
  DROP CONSTRAINT IF EXISTS quick_replies_attachment_folder,
  DROP CONSTRAINT IF EXISTS quick_replies_attachment_size,
  DROP CONSTRAINT IF EXISTS quick_replies_attachment_filename,
  DROP CONSTRAINT IF EXISTS quick_replies_attachment_text;

ALTER TABLE public.quick_replies
  ADD CONSTRAINT quick_replies_attachment_complete CHECK (
    (attachment_path IS NULL AND attachment_kind IS NULL AND attachment_filename IS NULL
       AND attachment_mime IS NULL AND attachment_size IS NULL)
    OR
    (attachment_path IS NOT NULL AND attachment_kind IS NOT NULL AND attachment_filename IS NOT NULL
       AND attachment_mime IS NOT NULL AND attachment_size IS NOT NULL)
  ),
  ADD CONSTRAINT quick_replies_attachment_kind CHECK (
    attachment_kind IS NULL OR attachment_kind IN ('image', 'video', 'document')
  ),
  -- La carpeta de la empresa y un solo nombre detrás, con caracteres que una
  -- URL no cambia: así la ruta guardada y la de un mensaje enviado coinciden.
  ADD CONSTRAINT quick_replies_attachment_folder CHECK (
    attachment_path IS NULL
    OR attachment_path COLLATE "C" ~ ('^account-' || account_id::text || '/[A-Za-z0-9][A-Za-z0-9._-]{0,149}$')
  ),
  ADD CONSTRAINT quick_replies_attachment_size CHECK (
    attachment_size IS NULL OR attachment_size BETWEEN 1 AND 16777216
  ),
  ADD CONSTRAINT quick_replies_attachment_filename CHECK (
    attachment_filename IS NULL OR char_length(attachment_filename) BETWEEN 1 AND 120
  ),
  -- Solo las respuestas de texto llevan archivo, y su texto es el pie.
  ADD CONSTRAINT quick_replies_attachment_text CHECK (
    attachment_path IS NULL
    OR (kind = 'text' AND char_length(coalesce(content_text, '')) <= 1024)
  );

-- ------------------------------------------------------------
-- 3. Archivos en uso
--
-- La misma función de la 085 con una fuente más: el adjunto de una respuesta
-- rápida. El resto del cuerpo no cambia.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.unused_chat_media(p_account uuid, p_paths text[])
RETURNS SETOF text
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  WITH sent AS (
    SELECT DISTINCT public.chat_media_path(m.media_url, p_account) AS path
    FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE c.account_id = p_account AND m.media_url LIKE '%/chat-media/%'
  ), configured AS (
    SELECT header_media_url AS value FROM public.message_templates WHERE account_id = p_account
    UNION ALL
    SELECT header_media_url FROM public.broadcasts WHERE account_id = p_account
    UNION ALL
    SELECT concat(content_text, interactive_payload) FROM public.quick_replies WHERE account_id = p_account
    UNION ALL
    SELECT attachment_path FROM public.quick_replies
      WHERE account_id = p_account AND attachment_path IS NOT NULL
    UNION ALL
    SELECT s.step_config::text FROM public.automation_steps s
      JOIN public.automations a ON a.id = s.automation_id WHERE a.account_id = p_account
    UNION ALL
    SELECT n.config::text FROM public.flow_nodes n
      JOIN public.flows f ON f.id = n.flow_id WHERE f.account_id = p_account
    UNION ALL
    -- Enviado a otra persona y todavía sin guardar.
    SELECT payload ->> 'media_url' FROM public.background_jobs
      WHERE account_id = p_account AND kind = 'message.save' AND status <> 'done'
  )
  SELECT p.path FROM unnest(p_paths) AS p(path)
  WHERE NOT EXISTS (SELECT 1 FROM sent WHERE sent.path = p.path)
    AND NOT EXISTS (SELECT 1 FROM configured WHERE strpos(configured.value, p.path) > 0);
$$;

REVOKE ALL ON FUNCTION public.unused_chat_media(uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.unused_chat_media(uuid, text[]) TO service_role;

-- ------------------------------------------------------------
-- 4. Crear con adjunto
--
-- La de la 090 con un parámetro más al final y valor por defecto: la llamada
-- de la aplicación anterior, con siete parámetros por nombre, sigue valiendo.
-- ------------------------------------------------------------

DROP FUNCTION IF EXISTS public.create_quick_reply(uuid, uuid, text, text, text, jsonb, text);

CREATE OR REPLACE FUNCTION public.create_quick_reply(
  p_account uuid, p_user uuid, p_title text, p_kind text,
  p_content text DEFAULT NULL, p_payload jsonb DEFAULT NULL, p_shortcut text DEFAULT NULL,
  p_attachment jsonb DEFAULT NULL
) RETURNS public.quick_replies
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_reply public.quick_replies;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('quick-replies:' || p_account::text, 0));
  IF (SELECT count(*) FROM public.quick_replies WHERE account_id = p_account) >= 300 THEN
    RAISE EXCEPTION 'quick_reply_limit' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.quick_replies (
    account_id, user_id, title, kind, content_text, interactive_payload, shortcut,
    attachment_path, attachment_kind, attachment_filename, attachment_mime, attachment_size
  ) VALUES (
    p_account, p_user, p_title, p_kind, p_content, p_payload, p_shortcut,
    p_attachment ->> 'path', p_attachment ->> 'kind', p_attachment ->> 'filename',
    p_attachment ->> 'mime', (p_attachment ->> 'size')::integer
  )
  RETURNING * INTO v_reply;
  RETURN v_reply;
END;
$$;
REVOKE ALL ON FUNCTION public.create_quick_reply(uuid, uuid, text, text, text, jsonb, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_quick_reply(uuid, uuid, text, text, text, jsonb, text, jsonb)
  TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('095', 'supabase/migrations/095_quick_reply_attachments.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  096_deal_closing_strict.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 096_deal_closing_strict
--
-- Un negocio se cierra, se reabre y cambia de monto una vez cerrado solo por
-- las funciones del servidor de la 094. Desde una sesión de navegador:
--
--   - no cambian `status`, `closed_at` ni los datos del cierre;
--   - un negocio cerrado no cambia de monto, moneda, etapa ni embudo;
--   - un negocio abierto no entra en una etapa de Ganados o Perdidos.
--
-- Título, notas, contacto, responsable y fecha estimada se siguen editando.
-- El servidor y el SQL de mantenimiento no tienen sesión y no se limitan.
--
-- CUÁNDO: DESPUÉS de desplegar la versión que cierra por el servidor. Las
-- pestañas abiertas con la versión anterior dejan de poder cerrar negocios
-- hasta que recargan. Necesita la 094. Idempotente. Ejecutar en una
-- transacción.
--
-- Vuelta atrás, en caliente:
--   DROP TRIGGER IF EXISTS guard_deal_writes ON public.deals;
-- ============================================================

SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
  IF to_regclass('public.deal_transitions') IS NULL THEN
    RAISE EXCEPTION 'La 096 necesita la 094 (cierre de negocios) aplicada antes.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_deal_writes() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_role text;
BEGIN
  -- El servidor, y los disparadores que limpian al borrar un contacto.
  IF (SELECT auth.uid()) IS NULL OR current_setting('wacrm.deal_guard', true) = 'off' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF coalesce(NEW.status, 'open') <> 'open' OR NEW.closed_at IS NOT NULL OR NEW.lost_reason_id IS NOT NULL
      OR NEW.lost_reason_note IS NOT NULL OR NEW.products_note IS NOT NULL OR NEW.closed_by IS NOT NULL
      OR NEW.is_new_customer IS NOT NULL
    THEN
      RAISE EXCEPTION 'A deal is closed through the server' USING ERRCODE = '42501';
    END IF;
  ELSE
    IF NEW.status IS DISTINCT FROM OLD.status OR NEW.closed_at IS DISTINCT FROM OLD.closed_at
      OR NEW.lost_reason_id IS DISTINCT FROM OLD.lost_reason_id
      OR NEW.lost_reason_note IS DISTINCT FROM OLD.lost_reason_note
      OR NEW.products_note IS DISTINCT FROM OLD.products_note
      OR NEW.closed_by IS DISTINCT FROM OLD.closed_by
      OR NEW.is_new_customer IS DISTINCT FROM OLD.is_new_customer
    THEN
      RAISE EXCEPTION 'A deal is closed and reopened through the server' USING ERRCODE = '42501';
    END IF;
    IF coalesce(OLD.status, 'open') <> 'open' AND (
      NEW.value IS DISTINCT FROM OLD.value OR NEW.currency IS DISTINCT FROM OLD.currency
      OR NEW.stage_id IS DISTINCT FROM OLD.stage_id OR NEW.pipeline_id IS DISTINCT FROM OLD.pipeline_id)
    THEN
      RAISE EXCEPTION 'A closed deal keeps its amount and stage' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Entrar en una etapa de cierre es cerrar.
  IF TG_OP = 'INSERT' OR NEW.stage_id IS DISTINCT FROM OLD.stage_id THEN
    SELECT s.role INTO v_role FROM public.pipeline_stages s WHERE s.id = NEW.stage_id;
    IF v_role IN ('won', 'lost') THEN
      RAISE EXCEPTION 'A deal enters a closing stage through the server' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_deal_writes() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER guard_deal_writes BEFORE INSERT OR UPDATE ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.guard_deal_writes();

INSERT INTO public.schema_release (version, bundle)
VALUES ('096', 'supabase/migrations/096_deal_closing_strict.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  097_ad_conversions.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 097_ad_conversions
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
  'Envío de ventas a Meta por empresa (097). Apagado si no hay fila. Lo lee y lo escribe el servidor.';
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
  'Avisos de ventas a plataformas de anuncios (097): uno por fila, se haya enviado o no. La tabla es la cola. Solo servidor.';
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
VALUES ('097', 'supabase/migrations/097_ad_conversions.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  098_inbox_pin_and_unread_mark.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 098_inbox_pin_and_unread_mark
--
-- Cada persona puede fijar chats arriba de su lista y marcar un chat como no
-- leído para volver a él.
--
--   1. `conversation_user_state`: lo que una persona fijó o marcó en un chat.
--      Es suyo: nadie más lo lee. No toca los mensajes sin leer de la empresa.
--   2. `set_conversation_user_state`: la única forma de escribirlo. Como
--      mucho cinco chats fijados por persona.
--   3. `inbox_user_state` e `inbox_pinned`: lo que la bandeja pide al abrir.
--   4. Al salir de una empresa se borra lo que esa persona fijó o marcó en ella.
--   5. `inbox_page`: el filtro «sin leer» incluye los chats que marcó quien
--      pregunta. Misma firma; sin marcas, devuelve lo mismo que antes.
--
-- Se aplica ANTES de desplegar; la aplicación anterior sigue igual. Necesita
-- la 061, la 073 y la 084. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Estado personal de un chat
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.conversation_user_state (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  pinned_at timestamptz,
  marked_unread_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, conversation_id)
);

COMMENT ON TABLE public.conversation_user_state IS
  'Lo que cada persona fijó o marcó como no leído en su bandeja. La escribe set_conversation_user_state.';
COMMENT ON COLUMN public.conversation_user_state.pinned_at IS
  'Cuándo lo fijó. Nulo: no está fijado. El más reciente va primero.';
COMMENT ON COLUMN public.conversation_user_state.marked_unread_at IS
  'Cuándo lo marcó como no leído. Nulo: sin marca. No cambia conversations.unread_count.';

CREATE INDEX IF NOT EXISTS idx_conversation_user_state_conversation
  ON public.conversation_user_state (conversation_id);
CREATE INDEX IF NOT EXISTS idx_conversation_user_state_account
  ON public.conversation_user_state (account_id);

ALTER TABLE public.conversation_user_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.conversation_user_state FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.conversation_user_state TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.conversation_user_state TO service_role;

-- Cada persona lee lo suyo, y solo mientras puede leer conversaciones.
DROP POLICY IF EXISTS conversation_user_state_select ON public.conversation_user_state;
CREATE POLICY conversation_user_state_select ON public.conversation_user_state
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid())
    AND account_id = (SELECT public.permitted_account('conversations.read')));

-- El chat y la persona son de la empresa de la fila (073).
CREATE OR REPLACE TRIGGER enforce_same_account
  BEFORE INSERT OR UPDATE OF account_id, conversation_id, user_id ON public.conversation_user_state
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_account('account_id', 'conversation_id:conversation', 'user_id:user');

-- Las demás pestañas y dispositivos de la persona se enteran al momento.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime')
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'conversation_user_state')
  THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.conversation_user_state;
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 2. Escribir
-- ------------------------------------------------------------

-- NULL en un parámetro: ese dato no cambia. Devuelve la fila, o
-- {"ok": false, "reason": "pin_limit", "limit": 5} si ya hay cinco fijados.
-- Un chat que no existe y uno que no se puede leer dan el mismo error.
CREATE OR REPLACE FUNCTION public.set_conversation_user_state(
  p_conversation_id uuid, p_pinned boolean DEFAULT NULL, p_marked_unread boolean DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_account uuid;
  v_limit constant integer := 5;
  v_row public.conversation_user_state;
BEGIN
  IF p_pinned IS NULL AND p_marked_unread IS NULL THEN
    RAISE EXCEPTION 'Nothing to change' USING ERRCODE = '22023';
  END IF;
  IF v_user IS NOT NULL THEN
    SELECT c.account_id INTO v_account FROM public.conversations c
    WHERE c.id = p_conversation_id
      AND c.account_id = public.permitted_account('conversations.read');
  END IF;
  IF v_account IS NULL THEN
    RAISE EXCEPTION 'Conversation not available' USING ERRCODE = '42501';
  END IF;

  -- Dos dispositivos a la vez: el límite se cuenta de uno en uno.
  PERFORM pg_advisory_xact_lock(hashtextextended('conversation_user_state:' || v_user, 0));

  IF p_pinned IS TRUE
    AND NOT EXISTS (SELECT 1 FROM public.conversation_user_state s
      WHERE s.user_id = v_user AND s.conversation_id = p_conversation_id AND s.pinned_at IS NOT NULL)
    AND (SELECT count(*) FROM public.conversation_user_state s
      WHERE s.user_id = v_user AND s.account_id = v_account AND s.pinned_at IS NOT NULL) >= v_limit
  THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'pin_limit', 'limit', v_limit);
  END IF;

  INSERT INTO public.conversation_user_state AS s
    (account_id, user_id, conversation_id, pinned_at, marked_unread_at)
  VALUES (v_account, v_user, p_conversation_id,
    CASE WHEN p_pinned IS TRUE THEN now() END,
    CASE WHEN p_marked_unread IS TRUE THEN now() END)
  ON CONFLICT (user_id, conversation_id) DO UPDATE SET
    account_id = EXCLUDED.account_id,
    -- Fijar otra vez lo ya fijado no lo mueve de sitio.
    pinned_at = CASE WHEN p_pinned IS NULL THEN s.pinned_at
      WHEN p_pinned THEN coalesce(s.pinned_at, now()) END,
    marked_unread_at = CASE WHEN p_marked_unread IS NULL THEN s.marked_unread_at
      WHEN p_marked_unread THEN now() END,
    updated_at = clock_timestamp()
  RETURNING s.* INTO v_row;

  RETURN jsonb_build_object('ok', true,
    'conversation_id', v_row.conversation_id, 'pinned_at', v_row.pinned_at,
    'marked_unread_at', v_row.marked_unread_at, 'updated_at', v_row.updated_at);
END;
$$;

-- ------------------------------------------------------------
-- 3. Leer
-- ------------------------------------------------------------

-- Todo lo que quien pregunta tiene fijado o marcado. jsonb, para no depender
-- del límite de filas de la API.
CREATE OR REPLACE FUNCTION public.inbox_user_state() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('at', now(), 'rows', coalesce(jsonb_agg(jsonb_build_object(
      'conversation_id', s.conversation_id, 'pinned_at', s.pinned_at,
      'marked_unread_at', s.marked_unread_at, 'updated_at', s.updated_at)
    ORDER BY s.conversation_id), '[]'::jsonb))
  FROM public.conversation_user_state s
  WHERE s.user_id = (SELECT auth.uid())
    AND s.account_id = (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid()))
    AND (s.pinned_at IS NOT NULL OR s.marked_unread_at IS NOT NULL);
$$;

-- Los chats fijados de quien pregunta, estén donde estén en la lista.
CREATE OR REPLACE FUNCTION public.inbox_pinned() RETURNS SETOF public.conversations
LANGUAGE sql STABLE ROWS 5 SET search_path = '' AS $$
  SELECT c.* FROM public.conversation_user_state s
  JOIN public.conversations c ON c.id = s.conversation_id
  WHERE s.user_id = (SELECT auth.uid()) AND s.pinned_at IS NOT NULL
    AND c.account_id = (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid()))
  ORDER BY s.pinned_at DESC, c.id
  LIMIT 20;
$$;

-- ------------------------------------------------------------
-- 4. Al salir de una empresa
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.forget_conversation_user_state() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.conversation_user_state
  WHERE user_id = OLD.user_id AND account_id = OLD.account_id;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER forget_conversation_user_state
  AFTER UPDATE OF account_id ON public.profiles
  FOR EACH ROW WHEN (OLD.account_id IS DISTINCT FROM NEW.account_id)
  EXECUTE FUNCTION public.forget_conversation_user_state();

-- ------------------------------------------------------------
-- 5. La lista: «sin leer» incluye lo que marcó quien pregunta.
-- Igual que en la 084 salvo la condición de p_status = ’unread’, en las dos
-- ramas. El orden y el cursor no cambian.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.inbox_page(
  p_status text DEFAULT 'all', p_queue text DEFAULT 'all', p_search text DEFAULT NULL,
  p_tag_ids uuid[] DEFAULT NULL, p_company text DEFAULT NULL, p_unreplied boolean DEFAULT false,
  p_oldest_first boolean DEFAULT false, p_cursor_at timestamptz DEFAULT NULL, p_cursor_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 100
) RETURNS SETOF public.conversations
LANGUAGE plpgsql STABLE ROWS 100 SET search_path = '' SET plan_cache_mode = 'force_custom_plan' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_account uuid := (SELECT p.account_id FROM public.profiles p WHERE p.user_id = v_user);
  -- Lo escrito es texto: sus comodines se buscan tal cual.
  v_like text := '%' || regexp_replace(nullif(btrim(p_search), ''), '([\\%_])', '\\\1', 'g') || '%';
  v_limit integer := least(greatest(p_limit, 1), 500);
BEGIN
  IF p_oldest_first THEN
    RETURN QUERY SELECT c.* FROM public.conversations c
    WHERE c.account_id = v_account
      AND (p_cursor_id IS NULL
        OR (p_cursor_at IS NULL AND (c.last_message_at IS NOT NULL OR c.id > p_cursor_id))
        OR (p_cursor_at IS NOT NULL AND (c.last_message_at, c.id) > (p_cursor_at, p_cursor_id)))
      AND (p_status = 'all'
        OR (p_status = 'unread' AND (c.unread_count > 0 OR EXISTS (
          SELECT 1 FROM public.conversation_user_state s
          WHERE s.conversation_id = c.id AND s.user_id = v_user AND s.marked_unread_at IS NOT NULL)))
        OR (p_status = 'snoozed' AND c.status = 'pending' AND c.snoozed_until IS NOT NULL) OR c.status = p_status)
      AND (p_queue = 'all' OR (p_queue = 'mine' AND c.assigned_agent_id = v_user)
        OR (p_queue = 'unassigned' AND c.assigned_agent_id IS NULL)
        OR (p_queue = 'team' AND c.assigned_agent_id <> v_user)
        OR (p_queue = 'ai' AND c.assigned_agent_id IS NULL AND NOT c.ai_autoreply_disabled AND c.status = 'open'))
      AND (NOT p_unreplied OR c.last_inbox_sender = 'customer')
      AND (p_tag_ids IS NULL OR c.contact_id IN (SELECT t.contact_id FROM public.contact_tags t WHERE t.tag_id = ANY (p_tag_ids)))
      AND (p_company IS NULL OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND btrim(k.company) = p_company))
      AND (v_like IS NULL OR c.last_message_text ILIKE v_like OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND (k.name ILIKE v_like OR k.phone ILIKE v_like)))
    ORDER BY c.last_message_at NULLS FIRST, c.id LIMIT v_limit;
  ELSE
    RETURN QUERY SELECT c.* FROM public.conversations c
    WHERE c.account_id = v_account
      AND (p_cursor_id IS NULL
        OR (p_cursor_at IS NULL AND c.last_message_at IS NULL AND c.id < p_cursor_id)
        OR (p_cursor_at IS NOT NULL AND (c.last_message_at IS NULL OR (c.last_message_at, c.id) < (p_cursor_at, p_cursor_id))))
      AND (p_status = 'all'
        OR (p_status = 'unread' AND (c.unread_count > 0 OR EXISTS (
          SELECT 1 FROM public.conversation_user_state s
          WHERE s.conversation_id = c.id AND s.user_id = v_user AND s.marked_unread_at IS NOT NULL)))
        OR (p_status = 'snoozed' AND c.status = 'pending' AND c.snoozed_until IS NOT NULL) OR c.status = p_status)
      AND (p_queue = 'all' OR (p_queue = 'mine' AND c.assigned_agent_id = v_user)
        OR (p_queue = 'unassigned' AND c.assigned_agent_id IS NULL)
        OR (p_queue = 'team' AND c.assigned_agent_id <> v_user)
        OR (p_queue = 'ai' AND c.assigned_agent_id IS NULL AND NOT c.ai_autoreply_disabled AND c.status = 'open'))
      AND (NOT p_unreplied OR c.last_inbox_sender = 'customer')
      AND (p_tag_ids IS NULL OR c.contact_id IN (SELECT t.contact_id FROM public.contact_tags t WHERE t.tag_id = ANY (p_tag_ids)))
      AND (p_company IS NULL OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND btrim(k.company) = p_company))
      AND (v_like IS NULL OR c.last_message_text ILIKE v_like OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND (k.name ILIKE v_like OR k.phone ILIKE v_like)))
    ORDER BY c.last_message_at DESC NULLS LAST, c.id DESC LIMIT v_limit;
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 6. Permisos de ejecución
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.set_conversation_user_state(uuid, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_conversation_user_state(uuid, boolean, boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.inbox_user_state() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inbox_user_state() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.inbox_pinned() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inbox_pinned() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.forget_conversation_user_state() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.inbox_page(text, text, text, uuid[], text, boolean, boolean, timestamptz, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inbox_page(text, text, text, uuid[], text, boolean, boolean, timestamptz, uuid, integer)
  TO authenticated, service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('098', 'supabase/migrations/098_inbox_pin_and_unread_mark.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  099_note_mentions.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 099_note_mentions
--
-- Mencionar a un compañero en una nota interna de un contacto.
--
--   1. `contact_note_mentions`: a quién se avisó por cada nota. La escribe y
--      la lee solo el servidor.
--   2. `mentionable_members`: de una lista de personas, las que son de la
--      empresa y pueden leer contactos y conversaciones.
--   3. `record_note_mentions`: anota las menciones de una nota y crea el aviso
--      de cada persona. A quien escribe no se le avisa. Repetirla no duplica.
--   4. Al borrarse una mención se borra su aviso.
--   5. Tipo de aviso `note_mention`, añadido a los que ya haya. Lo lee quien
--      conserva el permiso de leer contactos.
--
-- Se aplica ANTES de desplegar; la aplicación anterior sigue igual: no llama a
-- nada de esto y sus notas se guardan como siempre. Necesita la 061, la 077 y
-- la 078. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Menciones
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.contact_note_mentions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  note_id uuid NOT NULL REFERENCES public.contact_notes(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  mentioned_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  mentioned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  notification_id uuid REFERENCES public.notifications(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT contact_note_mentions_once UNIQUE (note_id, mentioned_user_id)
);

COMMENT ON TABLE public.contact_note_mentions IS
  'A quién se avisó por una nota interna. La escribe record_note_mentions; el navegador no la lee.';
COMMENT ON COLUMN public.contact_note_mentions.mentioned_by IS
  'Quién escribió la nota. Nulo si su cuenta ya no existe.';
COMMENT ON COLUMN public.contact_note_mentions.notification_id IS
  'El aviso que recibió. Nulo si ese aviso ya se borró.';

CREATE INDEX IF NOT EXISTS idx_contact_note_mentions_user
  ON public.contact_note_mentions (mentioned_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contact_note_mentions_contact
  ON public.contact_note_mentions (contact_id);
CREATE INDEX IF NOT EXISTS idx_contact_note_mentions_account
  ON public.contact_note_mentions (account_id);
CREATE INDEX IF NOT EXISTS idx_contact_note_mentions_notification
  ON public.contact_note_mentions (notification_id);
CREATE INDEX IF NOT EXISTS idx_contact_note_mentions_author
  ON public.contact_note_mentions (mentioned_by);

ALTER TABLE public.contact_note_mentions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contact_note_mentions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.contact_note_mentions TO service_role;

-- ------------------------------------------------------------
-- 2. A quién se puede mencionar
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.mentionable_members(p_account_id uuid, p_user_ids uuid[])
RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(array_agg(p.user_id ORDER BY p.user_id), '{}'::uuid[])
  FROM public.profiles p
  WHERE p.account_id = p_account_id
    AND p.user_id = ANY (p_user_ids)
    AND public.account_user_has_permission(p.account_id, p.user_id, 'contacts.read')
    AND public.account_user_has_permission(p.account_id, p.user_id, 'conversations.read');
$$;

-- ------------------------------------------------------------
-- 3. Tipo de aviso: se añade a los que ya admita la tabla.
--
-- Otras migraciones amplían esta misma lista. Aquí no se reescribe: se lee la
-- que hay y se le suma un valor. Si no se entiende lo que hay, se detiene.
-- ------------------------------------------------------------

DO $$
DECLARE
  v_def text;
  v_types text[];
BEGIN
  SELECT pg_catalog.pg_get_constraintdef(c.oid) INTO v_def
  FROM pg_catalog.pg_constraint c
  WHERE c.conrelid = 'public.notifications'::regclass AND c.conname = 'notifications_type_check';

  IF v_def IS NULL THEN
    v_types := ARRAY['conversation_assigned', 'deal_assigned', 'task_due', 'ai_handoff', 'missed_call', 'webhook_failing'];
  ELSE
    IF position('''note_mention''' IN v_def) > 0 OR v_def ~ '[{,]note_mention[,}]' THEN
      RETURN;
    END IF;
    -- Forma habitual: ARRAY[’a’::text, ’b’::text].
    SELECT array_agg(DISTINCT m[1]) INTO v_types
    FROM regexp_matches(v_def, '''([a-z0-9_]+)''::text', 'g') AS m;
    -- Forma alternativa: ’{a,b}’::text[].
    IF v_types IS NULL THEN
      SELECT string_to_array(m[1], ',') INTO v_types
      FROM regexp_matches(v_def, '''\{([a-z0-9_,]+)\}''::text\[\]') AS m;
    END IF;
    IF v_types IS NULL THEN
      RAISE EXCEPTION '099: no se pudo leer notifications_type_check (%); añadir note_mention a mano', v_def;
    END IF;
  END IF;

  v_types := v_types || 'note_mention'::text;
  ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
  EXECUTE format(
    'ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (%s))',
    (SELECT string_agg(quote_literal(t), ', ' ORDER BY t) FROM unnest(v_types) AS t));
END;
$$;

-- Quien dejó de poder leer contactos deja de leer estos avisos. Política
-- aparte: se suma a las que ya hay, sin tocarlas.
DROP POLICY IF EXISTS note_mention_read ON public.notifications;
CREATE POLICY note_mention_read ON public.notifications
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (type <> 'note_mention' OR account_id = (SELECT public.permitted_account('contacts.read')));

-- ------------------------------------------------------------
-- 4. Anotar las menciones de una nota y avisar
-- ------------------------------------------------------------

-- Devuelve {"notified": [...], "skipped": [...], "conversation_id": ...}.
-- `skipped`: personas que no son de la empresa o no pueden ver el chat.
-- Quien escribe no aparece en ninguna de las dos listas.
CREATE OR REPLACE FUNCTION public.record_note_mentions(
  p_account_id uuid, p_note_id uuid, p_author uuid, p_user_ids uuid[]
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_note public.contact_notes%ROWTYPE;
  v_conversation uuid;
  v_actor text;
  v_contact text;
  v_allowed uuid[];
  v_target uuid;
  v_notice uuid;
  v_notified uuid[] := '{}';
  v_skipped uuid[] := '{}';
BEGIN
  IF p_user_ids IS NULL OR array_position(p_user_ids, NULL) IS NOT NULL
    OR (SELECT count(DISTINCT u) FROM unnest(p_user_ids) AS u) > 10 THEN
    RAISE EXCEPTION 'Expected at most 10 mentions' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_note FROM public.contact_notes n
  WHERE n.id = p_note_id AND n.account_id = p_account_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Note not found' USING ERRCODE = '22023';
  END IF;

  SELECT c.id INTO v_conversation FROM public.conversations c
  WHERE c.account_id = p_account_id AND c.contact_id = v_note.contact_id
  ORDER BY c.created_at, c.id LIMIT 1;
  SELECT nullif(btrim(p.full_name), '') INTO v_actor FROM public.profiles p
  WHERE p.user_id = p_author AND p.account_id = p_account_id;
  SELECT coalesce(nullif(btrim(k.name), ''), k.phone) INTO v_contact FROM public.contacts k
  WHERE k.id = v_note.contact_id AND k.account_id = p_account_id;

  v_allowed := public.mentionable_members(p_account_id, p_user_ids);

  FOR v_target IN SELECT DISTINCT u FROM unnest(p_user_ids) AS u ORDER BY u LOOP
    CONTINUE WHEN v_target = p_author;
    IF NOT v_target = ANY (v_allowed) THEN
      v_skipped := v_skipped || v_target;
      CONTINUE;
    END IF;
    -- Ya avisada por esta nota.
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.contact_note_mentions m
      WHERE m.note_id = p_note_id AND m.mentioned_user_id = v_target);

    INSERT INTO public.notifications
      (account_id, user_id, type, conversation_id, contact_id, actor_user_id, title, body, data)
    VALUES (p_account_id, v_target, 'note_mention', v_conversation, v_note.contact_id, p_author,
      'Te mencionaron en una nota',
      coalesce(v_actor, 'Alguien') || ' te mencionó en una nota sobre ' || coalesce(v_contact, 'un contacto'),
      jsonb_strip_nulls(jsonb_build_object(
        'actor_name', v_actor, 'contact_name', v_contact, 'note_id', p_note_id)))
    RETURNING id INTO v_notice;

    INSERT INTO public.contact_note_mentions
      (account_id, note_id, contact_id, mentioned_user_id, mentioned_by, notification_id)
    VALUES (p_account_id, p_note_id, v_note.contact_id, v_target, p_author, v_notice);

    v_notified := v_notified || v_target;
  END LOOP;

  RETURN jsonb_build_object('notified', to_jsonb(v_notified), 'skipped', to_jsonb(v_skipped),
    'conversation_id', v_conversation);
END;
$$;

-- ------------------------------------------------------------
-- 5. Al borrarse una mención (se borró la nota o el contacto), su aviso
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.forget_note_mention() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.notifications
  WHERE id = OLD.notification_id AND type = 'note_mention';
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER forget_note_mention
  AFTER DELETE ON public.contact_note_mentions
  FOR EACH ROW WHEN (OLD.notification_id IS NOT NULL)
  EXECUTE FUNCTION public.forget_note_mention();

-- ------------------------------------------------------------
-- 6. Permisos de ejecución: solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.mentionable_members(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mentionable_members(uuid, uuid[]) TO service_role;
REVOKE ALL ON FUNCTION public.record_note_mentions(uuid, uuid, uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_note_mentions(uuid, uuid, uuid, uuid[]) TO service_role;
REVOKE ALL ON FUNCTION public.forget_note_mention() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('099', 'supabase/migrations/099_note_mentions.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  100_loss_report.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 100_loss_report
--
-- Informe de por qué se pierden las ventas, sumado en la base:
--
--   1. `loss_report_facts`: una fila por negocio cerrado en un intervalo, con
--      el motivo, el vendedor, la etapa en que se perdió, el origen, cuándo
--      entró el cliente y cuánto tardó una persona en contestarle.
--   2. `loss_report`: las cifras de un periodo y del anterior, por motivo,
--      vendedor, etapa, origen, anuncio, día y hora de entrada y tiempo de
--      primera respuesta. El día se corta en la zona de la empresa y los
--      importes van por moneda.
--   3. `loss_report_list`: los negocios perdidos que componen una fila.
--
-- Las tres reciben la empresa y solo las ejecuta el servidor, que decide
-- antes qué puede ver cada persona.
--
-- Se aplica ANTES de desplegar. Solo añade: la aplicación anterior no usa
-- nada de esto y sigue igual. Necesita la 084 y la migración de cierre de
-- negocios (`deal_transitions`, `deal_loss_reasons`, `pipeline_stages.role`).
-- Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
  IF to_regclass('public.deal_transitions') IS NULL OR to_regclass('public.deal_loss_reasons') IS NULL THEN
    RAISE EXCEPTION 'Falta la migración de cierre de negocios: aplícala antes que esta';
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 1. Un negocio cerrado sin fecha de cierre no entra en ningún periodo
-- ------------------------------------------------------------

-- Mismo criterio que la 039: la última modificación es la mejor aproximación.
UPDATE public.deals
SET closed_at = coalesce(updated_at, created_at, now())
WHERE status IN ('won', 'lost') AND closed_at IS NULL;

-- ------------------------------------------------------------
-- 2. Una fila por negocio cerrado
-- ------------------------------------------------------------

-- `p_start` incluido, `p_end` excluido. Las columnas `*_key` son las claves de
-- cada desglose; nulas cuando el negocio no entra en él.
CREATE OR REPLACE FUNCTION public.loss_report_facts(
  p_account uuid, p_start timestamptz, p_end timestamptz,
  p_pipeline uuid DEFAULT NULL, p_assignee uuid DEFAULT NULL, p_unassigned boolean DEFAULT false
) RETURNS TABLE (
  deal_id uuid, status text, value numeric, currency text, assigned_to uuid, pipeline_id uuid,
  contact_id uuid, conversation_id uuid, closed_at timestamptz, reason_note text, source text,
  entry_at timestamptz, response_minutes double precision, hours_to_close double precision,
  reason_key text, seller_key text, stage_key text, ad_key text, response_key text, slot_key text
)
LANGUAGE sql STABLE ROWS 500 SET search_path = '' AS $$
  SELECT
    d.id, d.status, d.value, public.currency_code(d.currency), d.assigned_to, d.pipeline_id,
    d.contact_id, chat.id, d.closed_at,
    CASE WHEN d.status = 'lost' THEN d.lost_reason_note END,
    coalesce(k.source, 'no_contact'),
    entry.at,
    extract(epoch FROM reply.at - entry.at)::double precision / 60,
    extract(epoch FROM d.closed_at - entry.at)::double precision / 3600,
    -- Motivo: solo de los perdidos. Un motivo que no es de la empresa no cuenta.
    CASE WHEN d.status = 'lost' THEN coalesce(reason.id::text, 'none') END,
    coalesce(d.assigned_to::text, 'none'),
    -- Etapa en que se perdió: la de antes del cierre.
    CASE WHEN d.status <> 'lost' THEN NULL
      WHEN closing.created_deal THEN 'direct'
      WHEN st.id IS NOT NULL THEN st.id::text
      ELSE 'unknown' END,
    CASE WHEN k.source_campaign_id IS NOT NULL OR k.source_ad_id IS NOT NULL
      THEN coalesce(k.source_campaign_id, '') || '|' || coalesce(k.source_ad_id, '') END,
    CASE WHEN entry.at IS NULL THEN 'na'
      WHEN reply.at IS NULL THEN 'never'
      WHEN reply.at - entry.at < interval '5 minutes' THEN 'm5'
      WHEN reply.at - entry.at < interval '15 minutes' THEN 'm15'
      WHEN reply.at - entry.at < interval '1 hour' THEN 'h1'
      WHEN reply.at - entry.at < interval '4 hours' THEN 'h4'
      WHEN reply.at - entry.at < interval '24 hours' THEN 'h24'
      ELSE 'over' END,
    (extract(isodow FROM entry.at AT TIME ZONE a.timezone)::integer - 1)::text || ':'
      || extract(hour FROM entry.at AT TIME ZONE a.timezone)::integer::text
  FROM public.accounts a
  JOIN public.deals d ON d.account_id = a.id
  LEFT JOIN public.contacts k ON k.id = d.contact_id AND k.account_id = a.id
  -- Una conversación por contacto y empresa (036).
  LEFT JOIN public.conversations chat ON chat.account_id = a.id AND chat.contact_id = d.contact_id
  LEFT JOIN public.deal_loss_reasons reason ON reason.id = d.lost_reason_id AND reason.account_id = a.id
  -- El cierre que lo dejó perdido: guarda cómo estaba antes.
  LEFT JOIN LATERAL (
    SELECT x.created_deal, (x.previous ->> 'stage_id')::uuid AS stage_before
    FROM public.deal_transitions x
    WHERE x.deal_id = d.id AND x.account_id = a.id AND x.action = 'lost' AND x.undone_at IS NULL
    ORDER BY x.created_at DESC LIMIT 1
  ) closing ON d.status = 'lost'
  -- Sin cierre anotado (perdido antes de existir el libro), la etapa donde
  -- quedó, salvo que sea la de Perdidos.
  LEFT JOIN public.pipeline_stages st
    ON st.pipeline_id = d.pipeline_id
    AND st.id = CASE WHEN closing.created_deal IS NULL THEN d.stage_id ELSE closing.stage_before END
    AND (closing.created_deal IS NOT NULL OR st.role IS DISTINCT FROM 'lost')
  -- El cierre anterior del mismo contacto: lo de antes es de otra venta.
  LEFT JOIN LATERAL (
    SELECT max(o.closed_at) AS at
    FROM public.deals o
    WHERE o.account_id = a.id AND o.contact_id = d.contact_id AND o.id <> d.id
      AND o.status IN ('won', 'lost') AND o.closed_at < d.closed_at
  ) earlier ON d.contact_id IS NOT NULL
  -- Entrada: el primer mensaje del cliente de esta venta.
  LEFT JOIN LATERAL (
    SELECT m.created_at AS at
    FROM public.messages m
    WHERE m.conversation_id = chat.id AND m.sender_type = 'customer' AND m.content_type <> 'call'
      AND m.created_at > greatest(coalesce(earlier.at, '-infinity'::timestamptz), d.closed_at - interval '90 days')
      AND m.created_at <= d.closed_at
    ORDER BY m.created_at, m.id LIMIT 1
  ) entry ON chat.id IS NOT NULL
  -- Primera respuesta de una persona. Lo automático no cuenta.
  LEFT JOIN LATERAL (
    SELECT m.created_at AS at
    FROM public.messages m
    WHERE m.conversation_id = chat.id AND m.sender_type = 'agent' AND m.status <> 'failed'
      AND m.created_at > entry.at AND m.created_at <= d.closed_at
    ORDER BY m.created_at, m.id LIMIT 1
  ) reply ON entry.at IS NOT NULL
  WHERE a.id = p_account
    AND d.status IN ('won', 'lost') AND d.closed_at >= p_start AND d.closed_at < p_end
    AND (p_pipeline IS NULL OR d.pipeline_id = p_pipeline)
    AND (p_assignee IS NULL OR d.assigned_to = p_assignee)
    AND (NOT coalesce(p_unassigned, false) OR d.assigned_to IS NULL);
$$;

-- ------------------------------------------------------------
-- 3. Las cifras de un periodo y del anterior
-- ------------------------------------------------------------

-- `p_from` y `p_to` son días del calendario de la empresa, los dos incluidos.
-- El periodo anterior dura lo mismo y termina la víspera de `p_from`.
-- Cada fila de `rows` lleva los perdidos y ganados del periodo y del anterior
-- y el importe perdido por moneda. Los nombres van aparte, en `reasons`,
-- `sellers`, `stages`, `ads` y `pipelines`.
CREATE OR REPLACE FUNCTION public.loss_report(
  p_account uuid, p_from date, p_to date,
  p_pipeline uuid DEFAULT NULL, p_assignee uuid DEFAULT NULL, p_unassigned boolean DEFAULT false
) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH scope AS MATERIALIZED (
    SELECT a.timezone AS time_zone,
      p_from::timestamp AT TIME ZONE a.timezone AS cur_start,
      (p_to + 1)::timestamp AT TIME ZONE a.timezone AS cur_end,
      (p_from - (p_to - p_from + 1))::timestamp AT TIME ZONE a.timezone AS prev_start
    FROM public.accounts a WHERE a.id = p_account
  ), facts AS MATERIALIZED (
    SELECT f.*, f.closed_at >= s.cur_start AS cur
    FROM scope s CROSS JOIN LATERAL
      public.loss_report_facts(p_account, s.prev_start, s.cur_end, p_pipeline, p_assignee, p_unassigned) f
  ), totals AS (
    SELECT f.cur, jsonb_build_object(
      'lost', count(*) FILTER (WHERE f.status = 'lost'),
      'won', count(*) FILTER (WHERE f.status = 'won'),
      'without_reason', count(*) FILTER (WHERE f.reason_key = 'none'),
      'timed', count(*) FILTER (WHERE f.status = 'lost' AND f.hours_to_close IS NOT NULL),
      'avg_hours', avg(f.hours_to_close) FILTER (WHERE f.status = 'lost'),
      'median_hours', percentile_cont(0.5) WITHIN GROUP (ORDER BY f.hours_to_close) FILTER (WHERE f.status = 'lost')
    ) AS figures
    FROM facts f GROUP BY f.cur
  ), money AS (
    SELECT m.cur, jsonb_agg(jsonb_build_object('currency', m.currency, 'value', m.value, 'deals', m.deals)
      ORDER BY m.currency) AS amounts
    FROM (
      SELECT f.cur, f.currency, sum(f.value) AS value, count(*) AS deals
      FROM facts f WHERE f.status = 'lost' AND f.value > 0 GROUP BY 1, 2
    ) m GROUP BY m.cur
  ), cells AS (
    -- Cada negocio, una vez por desglose en el que entra.
    SELECT f.cur, f.status, f.value, f.currency, v.dim, v.key
    FROM facts f CROSS JOIN LATERAL (VALUES
      ('reason', f.reason_key), ('seller', f.seller_key), ('stage', f.stage_key), ('source', f.source),
      ('ad', f.ad_key), ('response', f.response_key), ('slot', f.slot_key)
    ) AS v(dim, key)
    WHERE v.key IS NOT NULL
  ), counted AS (
    SELECT c.dim, c.key,
      count(*) FILTER (WHERE c.cur AND c.status = 'lost') AS lost,
      count(*) FILTER (WHERE c.cur AND c.status = 'won') AS won,
      count(*) FILTER (WHERE NOT c.cur AND c.status = 'lost') AS prev_lost,
      count(*) FILTER (WHERE NOT c.cur AND c.status = 'won') AS prev_won
    FROM cells c GROUP BY 1, 2
  ), valued AS (
    SELECT v.dim, v.key, jsonb_agg(jsonb_build_object('currency', v.currency, 'value', v.value)
      ORDER BY v.currency) AS amounts
    FROM (
      SELECT c.dim, c.key, c.currency, sum(c.value) AS value
      FROM cells c WHERE c.cur AND c.status = 'lost' AND c.value > 0 GROUP BY 1, 2, 3
    ) v GROUP BY 1, 2
  ), listed AS (
    SELECT n.dim, jsonb_agg(jsonb_build_object(
      'key', n.key, 'lost', n.lost, 'won', n.won, 'prev_lost', n.prev_lost, 'prev_won', n.prev_won,
      'lost_value', coalesce(v.amounts, '[]'::jsonb)) ORDER BY n.lost DESC, n.key) AS list
    FROM counted n LEFT JOIN valued v ON v.dim = n.dim AND v.key = n.key
    GROUP BY n.dim
  ), nothing AS (
    SELECT jsonb_build_object('lost', 0, 'won', 0, 'without_reason', 0, 'timed', 0,
      'avg_hours', NULL, 'median_hours', NULL) AS figures
  )
  SELECT jsonb_build_object(
    'time_zone', s.time_zone,
    'from', p_from, 'to', p_to,
    'previous_from', p_from - (p_to - p_from + 1), 'previous_to', p_from - 1,
    'current', coalesce((SELECT t.figures FROM totals t WHERE t.cur), (SELECT figures FROM nothing)),
    'previous', coalesce((SELECT t.figures FROM totals t WHERE NOT t.cur), (SELECT figures FROM nothing)),
    'lost_value', coalesce((SELECT m.amounts FROM money m WHERE m.cur), '[]'::jsonb),
    'previous_lost_value', coalesce((SELECT m.amounts FROM money m WHERE NOT m.cur), '[]'::jsonb),
    'rows', coalesce((SELECT jsonb_object_agg(l.dim, l.list) FROM listed l), '{}'::jsonb),
    'reasons', (SELECT coalesce(jsonb_object_agg(r.id, jsonb_build_object(
        'label', r.label, 'archived', r.archived_at IS NOT NULL)), '{}'::jsonb)
      FROM public.deal_loss_reasons r WHERE r.account_id = p_account),
    'sellers', (SELECT coalesce(jsonb_object_agg(p.id, p.full_name), '{}'::jsonb)
      FROM public.profiles p WHERE p.account_id = p_account),
    'stages', (SELECT coalesce(jsonb_object_agg(st.id, jsonb_build_object(
        'name', st.name, 'pipeline_id', pl.id, 'pipeline', pl.name, 'position', st.position)), '{}'::jsonb)
      FROM public.pipeline_stages st JOIN public.pipelines pl ON pl.id = st.pipeline_id
      WHERE pl.account_id = p_account),
    'pipelines', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', pl.id, 'name', pl.name)
        ORDER BY pl.created_at NULLS LAST, pl.id), '[]'::jsonb)
      FROM public.pipelines pl WHERE pl.account_id = p_account),
    'ads', (SELECT coalesce(jsonb_object_agg(x.key, jsonb_build_object(
        'campaign', (SELECT c.name FROM public.ad_campaigns c
          WHERE c.account_id = p_account AND c.external_id = nullif(split_part(x.key, '|', 1), '')
          ORDER BY c.created_at, c.id LIMIT 1),
        'ad', (SELECT e.ad_name FROM public.ad_entities e
          WHERE e.account_id = p_account AND e.ad_id = nullif(split_part(x.key, '|', 2), '') LIMIT 1))), '{}'::jsonb)
      FROM (SELECT DISTINCT c.key FROM cells c WHERE c.dim = 'ad') x)
  ) FROM scope s;
$$;

-- ------------------------------------------------------------
-- 4. Los negocios perdidos de una fila
-- ------------------------------------------------------------

-- Perdidos del periodo, del más reciente al más antiguo. Sin `p_dim`, todos.
-- `weekday`, `band` (franja de tres horas) y `cell` (día y franja) salen del
-- día y la hora de entrada. El nombre del contacto y el chat solo viajan si el
-- servidor dice que quien pregunta puede verlos.
CREATE OR REPLACE FUNCTION public.loss_report_list(
  p_account uuid, p_from date, p_to date,
  p_pipeline uuid DEFAULT NULL, p_assignee uuid DEFAULT NULL, p_unassigned boolean DEFAULT false,
  p_dim text DEFAULT NULL, p_key text DEFAULT NULL,
  p_with_contact boolean DEFAULT false, p_with_chat boolean DEFAULT false,
  p_limit integer DEFAULT 50, p_offset integer DEFAULT 0
) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH scope AS MATERIALIZED (
    SELECT p_from::timestamp AT TIME ZONE a.timezone AS cur_start,
      (p_to + 1)::timestamp AT TIME ZONE a.timezone AS cur_end
    FROM public.accounts a WHERE a.id = p_account
  ), matched AS MATERIALIZED (
    SELECT f.*
    FROM scope s CROSS JOIN LATERAL
      public.loss_report_facts(p_account, s.cur_start, s.cur_end, p_pipeline, p_assignee, p_unassigned) f
    WHERE f.status = 'lost' AND (p_dim IS NULL OR p_key = CASE p_dim
      WHEN 'reason' THEN f.reason_key
      WHEN 'seller' THEN f.seller_key
      WHEN 'stage' THEN f.stage_key
      WHEN 'source' THEN f.source
      WHEN 'ad' THEN f.ad_key
      WHEN 'response' THEN f.response_key
      WHEN 'slot' THEN f.slot_key
      WHEN 'weekday' THEN split_part(f.slot_key, ':', 1)
      WHEN 'band' THEN (split_part(f.slot_key, ':', 2)::integer / 3)::text
      WHEN 'cell' THEN split_part(f.slot_key, ':', 1) || ':' || (split_part(f.slot_key, ':', 2)::integer / 3)::text
    END)
  ), page AS (
    SELECT * FROM matched m
    ORDER BY m.closed_at DESC, m.deal_id
    LIMIT least(greatest(coalesce(p_limit, 50), 1), 1000) OFFSET greatest(coalesce(p_offset, 0), 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM matched),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'deal_id', g.deal_id, 'title', d.title, 'value', g.value, 'currency', g.currency,
        'closed_at', g.closed_at,
        'reason_key', g.reason_key,
        'reason', (SELECT r.label FROM public.deal_loss_reasons r
          WHERE r.account_id = p_account AND r.id::text = g.reason_key),
        'reason_note', g.reason_note,
        'seller_key', g.seller_key,
        'seller', (SELECT p.full_name FROM public.profiles p WHERE p.account_id = p_account AND p.id = g.assigned_to),
        'pipeline', (SELECT pl.name FROM public.pipelines pl WHERE pl.account_id = p_account AND pl.id = g.pipeline_id),
        'stage_key', g.stage_key,
        'stage', (SELECT st.name FROM public.pipeline_stages st
          WHERE st.pipeline_id = g.pipeline_id AND st.id::text = g.stage_key),
        'source', g.source,
        'ad_key', g.ad_key,
        'campaign', (SELECT c.name FROM public.ad_campaigns c
          WHERE c.account_id = p_account AND c.external_id = nullif(split_part(g.ad_key, '|', 1), '')
          ORDER BY c.created_at, c.id LIMIT 1),
        'ad', (SELECT e.ad_name FROM public.ad_entities e
          WHERE e.account_id = p_account AND e.ad_id = nullif(split_part(g.ad_key, '|', 2), '') LIMIT 1),
        'entry_at', g.entry_at,
        'response_key', g.response_key, 'response_minutes', g.response_minutes,
        'hours_to_close', g.hours_to_close,
        'contact', CASE WHEN p_with_contact THEN (
          SELECT coalesce(nullif(btrim(k.name), ''), k.phone) FROM public.contacts k
          WHERE k.id = g.contact_id AND k.account_id = p_account) END,
        'conversation_id', CASE WHEN p_with_chat THEN g.conversation_id END
      ) ORDER BY g.closed_at DESC, g.deal_id)
      FROM page g JOIN public.deals d ON d.id = g.deal_id AND d.account_id = p_account), '[]'::jsonb)
  ) FROM scope;
$$;

-- ------------------------------------------------------------
-- 5. Permisos: solo el servidor
-- ------------------------------------------------------------

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'loss_report_facts(uuid, timestamptz, timestamptz, uuid, uuid, boolean)',
    'loss_report(uuid, date, date, uuid, uuid, boolean)',
    'loss_report_list(uuid, date, date, uuid, uuid, boolean, text, text, boolean, boolean, integer, integer)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END;
$$;

INSERT INTO public.schema_release (version, bundle)
VALUES ('100', 'supabase/migrations/100_loss_report.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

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
-- ##  102_product_catalog.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 102_product_catalog
--
-- Catálogo de productos de cada empresa: lo que la vendedora elige al armar
-- una cotización.
--
--   1. `products`: nombre, código, precio final, moneda, unidad, foto.
--   2. Lo lee cualquier integrante de la empresa. Solo escribe el servidor.
--
-- Se aplica ANTES de desplegar; la aplicación anterior no la usa y sigue
-- igual. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  sku text CHECK (sku IS NULL OR (sku = btrim(sku) AND char_length(sku) BETWEEN 1 AND 40)),
  description text CHECK (description IS NULL OR char_length(description) <= 300),
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  unit text NOT NULL DEFAULT '' CHECK (char_length(unit) <= 20),
  image_url text CHECK (image_url IS NULL OR char_length(image_url) <= 1000),
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  repurchase_days integer CHECK (repurchase_days IS NULL OR repurchase_days BETWEEN 1 AND 730),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.products IS
  'Catálogo de la empresa. Lo lee quien pertenece a ella; lo escribe el servidor.';
COMMENT ON COLUMN public.products.unit_price IS
  'Precio final, con impuesto incluido, en `currency`. Sin decimales si la moneda no los usa.';
COMMENT ON COLUMN public.products.sku IS
  'Código propio de la empresa. Único en ella sin distinguir mayúsculas. Opcional.';
COMMENT ON COLUMN public.products.unit IS
  'Texto corto que acompaña a la cantidad: kg, caja, hora. Vacío: no se muestra.';
COMMENT ON COLUMN public.products.repurchase_days IS
  'Días hasta la recompra habitual. Lo usará el recordatorio de recompra; aquí solo se guarda.';
COMMENT ON COLUMN public.products.is_active IS
  'Falso: archivado. No aparece en el cotizador; las cotizaciones ya hechas no cambian.';

CREATE UNIQUE INDEX IF NOT EXISTS products_account_sku
  ON public.products (account_id, lower(sku)) WHERE sku IS NOT NULL;
CREATE INDEX IF NOT EXISTS products_account_list
  ON public.products (account_id, is_active, sort_order, name, id);

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.products FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.products TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.products TO service_role;

DROP POLICY IF EXISTS products_select ON public.products;
-- Cualquier integrante de la empresa: la de su perfil, calculada una vez por
-- consulta. No usa `member_account()` (082), que puede no estar aplicada (D32).
CREATE POLICY products_select ON public.products FOR SELECT TO authenticated
  USING (account_id = (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid())));

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('102', 'supabase/migrations/102_product_catalog.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  103_quotes.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 103_quotes
--
-- Cotizaciones armadas desde el chat.
--
--   1. `quote_settings`: ajustes de la empresa (formato, vigencia, pie,
--      impuesto mostrado, quién cambia precios).
--   2. `quote_counters`: último número emitido por empresa.
--   3. `quotes` y `quote_lines`: la cotización y sus líneas. Cada línea copia
--      nombre y precio del producto: cambiar el catálogo no cambia lo enviado.
--   4. Guardar, numerar, enviar y anular: funciones que solo llama el servidor.
--      Los totales se calculan aquí, en decimal exacto.
--   5. Al borrar un chat o un contacto se retiran los archivos de sus
--      cotizaciones y, con el contacto, su nombre y su nota.
--
-- Se aplica ANTES de desplegar; la aplicación anterior no usa nada de esto.
-- Necesita la migración del catálogo (`products`), la 073, la 078, la 082 y la
-- 085. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Ajustes
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.quote_settings (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  format text NOT NULL DEFAULT 'image' CHECK (format IN ('image', 'pdf')),
  validity_unit text NOT NULL DEFAULT 'hours' CHECK (validity_unit IN ('days', 'hours')),
  validity_amount integer NOT NULL DEFAULT 24,
  number_prefix text NOT NULL DEFAULT '' CHECK (number_prefix ~ '^[A-Za-z0-9-]{0,8}$'),
  business_name text CHECK (business_name IS NULL OR char_length(btrim(business_name)) BETWEEN 1 AND 80),
  business_details text CHECK (business_details IS NULL OR char_length(business_details) <= 300),
  footer_text text CHECK (footer_text IS NULL OR char_length(footer_text) <= 400),
  show_logo boolean NOT NULL DEFAULT true,
  tax_mode text NOT NULL DEFAULT 'hidden' CHECK (tax_mode IN ('hidden', 'included')),
  tax_label text NOT NULL DEFAULT '' CHECK (char_length(tax_label) <= 12),
  tax_rate numeric(5,2) NOT NULL DEFAULT 0 CHECK (tax_rate >= 0 AND tax_rate <= 100),
  price_edit_min_role public.account_role_enum NOT NULL DEFAULT 'supervisor'
    CHECK (price_edit_min_role <> 'viewer'),
  max_discount_percent numeric(5,2) NOT NULL DEFAULT 0
    CHECK (max_discount_percent >= 0 AND max_discount_percent <= 100),
  caption_template text CHECK (caption_template IS NULL OR char_length(caption_template) <= 600),
  seller_label text CHECK (seller_label IS NULL OR (
    seller_label = btrim(seller_label) AND char_length(seller_label) BETWEEN 1 AND 20
    AND seller_label !~ '[[:cntrl:]]')),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT quote_settings_tax CHECK (tax_mode = 'hidden' OR (btrim(tax_label) <> '' AND tax_rate > 0)),
  CONSTRAINT quote_settings_validity CHECK (
    (validity_unit = 'days' AND validity_amount BETWEEN 1 AND 365)
    OR (validity_unit = 'hours' AND validity_amount BETWEEN 1 AND 720))
);

COMMENT ON TABLE public.quote_settings IS
  'Ajustes de cotización de la empresa. Sin fila valen los valores por defecto de las columnas.';
COMMENT ON COLUMN public.quote_settings.price_edit_min_role IS
  'Rol más bajo que cambia precios, añade líneas libres y descuenta sin tope.';
COMMENT ON COLUMN public.quote_settings.max_discount_percent IS
  'Descuento global máximo para quien no llega a `price_edit_min_role`. 0: ninguno.';
COMMENT ON COLUMN public.quote_settings.tax_mode IS
  '`included`: el documento añade «Incluye <tax_label> (<tax_rate> %)». El total no cambia.';
COMMENT ON COLUMN public.quote_settings.validity_unit IS
  'Unidad de la vigencia por defecto: days (1-365) u hours (1-720), con `validity_amount`. Por defecto, 24 horas (A4).';
COMMENT ON COLUMN public.quote_settings.seller_label IS
  'Etiqueta del documento junto al nombre de quien emite. Nula: la del idioma («Asesor»).';

ALTER TABLE public.quote_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.quote_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.quote_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.quote_settings TO service_role;
DROP POLICY IF EXISTS quote_settings_select ON public.quote_settings;
CREATE POLICY quote_settings_select ON public.quote_settings FOR SELECT TO authenticated
  USING (account_id = (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid())));

-- ------------------------------------------------------------
-- 2. Numeración
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.quote_counters (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  last_number bigint NOT NULL DEFAULT 0 CHECK (last_number >= 0)
);
COMMENT ON TABLE public.quote_counters IS
  'Último número de cotización emitido por empresa. Solo lo toca `prepare_quote`.';
ALTER TABLE public.quote_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.quote_counters FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.quote_counters TO service_role;

-- ------------------------------------------------------------
-- 3. Cotizaciones y líneas
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  number bigint CHECK (number IS NULL OR number > 0),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'issued', 'sent', 'accepted', 'voided')),
  revision integer NOT NULL DEFAULT 0,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  conversation_id uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  deal_id uuid REFERENCES public.deals(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  customer_name text CHECK (customer_name IS NULL OR char_length(customer_name) <= 120),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  discount_type text NOT NULL DEFAULT 'none' CHECK (discount_type IN ('none', 'percent', 'amount')),
  discount_value numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
  subtotal numeric(12,2) NOT NULL DEFAULT 0,
  discount_total numeric(12,2) NOT NULL DEFAULT 0,
  total numeric(12,2) NOT NULL DEFAULT 0,
  tax_mode text NOT NULL DEFAULT 'hidden' CHECK (tax_mode IN ('hidden', 'included')),
  tax_label text NOT NULL DEFAULT '',
  tax_rate numeric(5,2) NOT NULL DEFAULT 0,
  tax_amount numeric(12,2) NOT NULL DEFAULT 0,
  validity_unit text NOT NULL DEFAULT 'hours' CHECK (validity_unit IN ('days', 'hours')),
  validity_amount integer NOT NULL DEFAULT 24,
  valid_until timestamptz,
  doc_settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  file_path text,
  file_format text CHECK (file_format IS NULL OR file_format IN ('image', 'pdf')),
  file_bytes integer,
  file_pages integer,
  file_generated_at timestamptz,
  issued_at timestamptz,
  sent_at timestamptz,
  sent_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  last_sent_at timestamptz,
  send_count integer NOT NULL DEFAULT 0,
  last_message_id uuid,
  accepted_at timestamptz,
  accepted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  voided_at timestamptz,
  voided_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  void_reason text CHECK (void_reason IS NULL OR char_length(void_reason) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT quotes_percent_range CHECK (discount_type <> 'percent' OR discount_value <= 100),
  CONSTRAINT quotes_numbered_once_out_of_draft CHECK (status = 'draft' OR number IS NOT NULL),
  CONSTRAINT quotes_file_when_issued CHECK (status <> 'issued' OR file_path IS NOT NULL),
  CONSTRAINT quotes_validity CHECK (
    (validity_unit = 'days' AND validity_amount BETWEEN 1 AND 365)
    OR (validity_unit = 'hours' AND validity_amount BETWEEN 1 AND 720))
);

COMMENT ON TABLE public.quotes IS
  'Cotización de una empresa. La lee quien ve conversaciones; la escribe el servidor.';
COMMENT ON COLUMN public.quotes.number IS
  'Correlativo por empresa, sin huecos. Nulo hasta la primera vista previa. Con número no se borra: se anula.';
COMMENT ON COLUMN public.quotes.status IS
  'draft: editable. issued: con número y archivo, sin enviar. sent: enviada, ya no cambia. accepted. voided. «Vencida» no se guarda: es sent con valid_until (un instante) ya pasado.';
COMMENT ON COLUMN public.quotes.valid_until IS
  'Último instante en que vale. Días: el último segundo del último día en la hora de la empresa. Horas: emisión + horas. Lo fija `prepare_quote`.';
COMMENT ON COLUMN public.quotes.revision IS
  'Sube en cada guardado. El archivo solo se adjunta si no cambió entre tanto.';
COMMENT ON COLUMN public.quotes.doc_settings IS
  'Copia, al numerar, de lo que el documento toma de la empresa (nombre, datos, pie, logotipo, color, prefijo, idioma, etiqueta y nombre de quien atiende) y las fechas ya en la hora de la empresa.';
COMMENT ON COLUMN public.quotes.file_path IS
  'Nombre del objeto en el bucket `chat-media`. Nulo si no hay archivo vigente.';
COMMENT ON COLUMN public.quotes.last_message_id IS
  'Id en `messages` del último envío. Sin clave ajena: el mensaje puede borrarse con su chat.';

CREATE UNIQUE INDEX IF NOT EXISTS quotes_account_number
  ON public.quotes (account_id, number) WHERE number IS NOT NULL;
CREATE INDEX IF NOT EXISTS quotes_contact ON public.quotes (account_id, contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS quotes_conversation ON public.quotes (conversation_id);
CREATE INDEX IF NOT EXISTS quotes_deal ON public.quotes (deal_id);
CREATE INDEX IF NOT EXISTS quotes_sent ON public.quotes (account_id, sent_at) WHERE sent_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.quote_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  quote_id uuid NOT NULL REFERENCES public.quotes(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position BETWEEN 0 AND 59),
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  sku text,
  description text CHECK (description IS NULL OR char_length(description) <= 300),
  unit text NOT NULL DEFAULT '' CHECK (char_length(unit) <= 20),
  quantity numeric(9,3) NOT NULL CHECK (quantity > 0),
  list_price numeric(12,2) CHECK (list_price IS NULL OR list_price >= 0),
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  line_total numeric(12,2) NOT NULL DEFAULT 0,
  UNIQUE (quote_id, position)
);

COMMENT ON TABLE public.quote_lines IS
  'Líneas de una cotización. `name`, `sku`, `description`, `unit` y `list_price` son copia del producto al guardar.';
COMMENT ON COLUMN public.quote_lines.list_price IS
  'Precio de catálogo en el momento de guardar. Nulo en una línea libre.';
COMMENT ON COLUMN public.quote_lines.unit_price IS
  'Precio cobrado por unidad. Distinto de `list_price` solo si lo cambió quien puede.';

ALTER TABLE public.quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quote_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.quotes, public.quote_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.quotes, public.quote_lines TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.quotes, public.quote_lines TO service_role;

DROP POLICY IF EXISTS quotes_select ON public.quotes;
CREATE POLICY quotes_select ON public.quotes FOR SELECT TO authenticated
  USING (account_id = (SELECT public.permitted_account('conversations.read')));
DROP POLICY IF EXISTS quote_lines_select ON public.quote_lines;
CREATE POLICY quote_lines_select ON public.quote_lines FOR SELECT TO authenticated
  USING (account_id = (SELECT public.permitted_account('conversations.read')));

-- Contacto, chat y autor son de la misma empresa (misma regla que la 073).
CREATE OR REPLACE TRIGGER enforce_same_account
  BEFORE INSERT OR UPDATE OF account_id, contact_id, conversation_id, created_by ON public.quotes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_account(
    'account_id', 'contact_id:contact', 'conversation_id:conversation', 'created_by:user');

-- ------------------------------------------------------------
-- 4. Funciones
-- ------------------------------------------------------------

-- Decimales con que se cobra en una moneda: 0 o 2. Las de tres decimales se
-- tratan como de dos.
CREATE OR REPLACE FUNCTION public.currency_decimals(p_currency text) RETURNS integer
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT CASE WHEN upper(btrim(p_currency)) = ANY (ARRAY[
    'BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'
  ]) THEN 0 ELSE 2 END;
$$;

-- Si esta persona puede cambiar precios en esta empresa.
CREATE OR REPLACE FUNCTION public.quote_can_edit_prices(p_account uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce((
    SELECT public.account_role_rank(p.account_role) >= public.account_role_rank(coalesce(
      (SELECT s.price_edit_min_role FROM public.quote_settings s WHERE s.account_id = p_account),
      'supervisor'::public.account_role_enum))
    FROM public.profiles p
    WHERE p.user_id = p_user AND p.account_id = p_account
  ), false);
$$;

-- Totales de una cotización. Única fórmula; la aplicación solo la imita para
-- pintar mientras se escribe (src/lib/quotes/totals.ts).
--   línea     = redondeo(cantidad × precio)
--   subtotal  = suma de líneas
--   descuento = redondeo(subtotal × % / 100), o el importe sin pasar del subtotal
--   total     = subtotal − descuento
--   impuesto  = total − redondeo(total / (1 + tasa / 100)), solo informativo
-- El redondeo es al decimal de la moneda y la mitad sube.
CREATE OR REPLACE FUNCTION public.recalculate_quote(p_quote uuid) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v public.quotes%ROWTYPE;
  d integer;
  v_subtotal numeric;
  v_discount numeric;
  v_total numeric;
BEGIN
  SELECT * INTO v FROM public.quotes WHERE id = p_quote FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'quote_not_found'; END IF;
  d := public.currency_decimals(v.currency);

  IF EXISTS (SELECT 1 FROM public.quote_lines
             WHERE quote_id = p_quote AND round(quantity * unit_price, d) > 9999999999.99) THEN
    RAISE EXCEPTION 'quote_total_too_large';
  END IF;
  UPDATE public.quote_lines SET line_total = round(quantity * unit_price, d) WHERE quote_id = p_quote;
  SELECT coalesce(sum(line_total), 0) INTO v_subtotal FROM public.quote_lines WHERE quote_id = p_quote;
  IF v_subtotal > 9999999999.99 THEN RAISE EXCEPTION 'quote_total_too_large'; END IF;

  v_discount := CASE v.discount_type
    WHEN 'percent' THEN round(v_subtotal * v.discount_value / 100, d)
    WHEN 'amount' THEN least(round(v.discount_value, d), v_subtotal)
    ELSE 0 END;
  v_total := v_subtotal - v_discount;

  UPDATE public.quotes SET
    subtotal = v_subtotal,
    discount_total = v_discount,
    total = v_total,
    tax_amount = CASE WHEN tax_mode = 'included'
      THEN v_total - round(v_total / (1 + tax_rate / 100), d) ELSE 0 END
  WHERE id = p_quote;
END;
$$;

-- Crea un borrador (p_quote nulo) o sustituye el contenido de uno que todavía
-- no se envió. Devuelve su id. Todo o nada.
--
-- p_payload: { contact_id, conversation_id, note, discount_type,
--   discount_value, validity_unit, validity_amount,
--   lines: [{ product_id | null, quantity, unit_price | null,
--             name, description, unit }] }
-- De una línea de catálogo solo se leen product_id, quantity y unit_price: lo
-- demás se copia del producto. De una línea libre (product_id nulo) se leen
-- todos.
CREATE OR REPLACE FUNCTION public.save_quote_draft(
  p_account uuid, p_user uuid, p_quote uuid, p_payload jsonb
) RETURNS uuid
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_quote public.quotes%ROWTYPE;
  v_settings public.quote_settings%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_can_edit boolean := public.quote_can_edit_prices(p_account, p_user);
  v_decimals integer;
  v_contact uuid := nullif(p_payload ->> 'contact_id', '')::uuid;
  v_conversation uuid := nullif(p_payload ->> 'conversation_id', '')::uuid;
  v_note text := nullif(btrim(coalesce(p_payload ->> 'note', '')), '');
  v_discount_type text := coalesce(p_payload ->> 'discount_type', 'none');
  v_discount_value numeric := coalesce((p_payload ->> 'discount_value')::numeric, 0);
  v_validity_unit text;
  v_validity_amount integer;
  v_lines jsonb := coalesce(p_payload -> 'lines', '[]'::jsonb);
  v_old jsonb;
  v_line jsonb;
  v_prev jsonb;
  v_position integer := 0;
  v_product_id uuid;
  v_qty numeric;
  v_price numeric;
  v_list numeric;
  v_name text;
  v_sku text;
  v_description text;
  v_unit text;
  v_kept_product uuid;
  v_cap numeric;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE user_id = p_user AND account_id = p_account) THEN
    RAISE EXCEPTION 'quote_forbidden';
  END IF;
  IF jsonb_typeof(v_lines) <> 'array' OR jsonb_array_length(v_lines) > 60 THEN
    RAISE EXCEPTION 'quote_too_many_lines';
  END IF;
  IF v_discount_type NOT IN ('none', 'percent', 'amount') OR v_discount_value < 0
     OR v_discount_value > 9999999999.99
     OR (v_discount_type = 'percent' AND v_discount_value > 100) THEN
    RAISE EXCEPTION 'quote_invalid_discount';
  END IF;
  IF v_discount_type = 'none' THEN v_discount_value := 0; END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN RAISE EXCEPTION 'quote_invalid_note'; END IF;

  INSERT INTO public.quote_settings (account_id) VALUES (p_account)
    ON CONFLICT (account_id) DO NOTHING;
  SELECT * INTO v_settings FROM public.quote_settings WHERE account_id = p_account;

  -- Vigencia: las dos claves juntas, o ninguna (se toman los ajustes).
  IF (p_payload ? 'validity_unit') <> (p_payload ? 'validity_amount') THEN
    RAISE EXCEPTION 'quote_invalid_validity';
  END IF;
  v_validity_unit := coalesce(p_payload ->> 'validity_unit', v_settings.validity_unit);
  IF coalesce(p_payload ->> 'validity_amount', '') !~ '^[0-9]{1,4}$' AND p_payload ? 'validity_amount' THEN
    RAISE EXCEPTION 'quote_invalid_validity';
  END IF;
  v_validity_amount := coalesce((p_payload ->> 'validity_amount')::integer, v_settings.validity_amount);
  IF v_validity_unit NOT IN ('days', 'hours')
     OR (v_validity_unit = 'days' AND v_validity_amount NOT BETWEEN 1 AND 365)
     OR (v_validity_unit = 'hours' AND v_validity_amount NOT BETWEEN 1 AND 720) THEN
    RAISE EXCEPTION 'quote_invalid_validity';
  END IF;

  IF p_quote IS NULL THEN
    IF v_contact IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.contacts WHERE id = v_contact AND account_id = p_account) THEN
      RAISE EXCEPTION 'quote_contact_not_found';
    END IF;
    INSERT INTO public.quotes (account_id, contact_id, created_by, currency, validity_unit, validity_amount)
    SELECT p_account, v_contact, p_user, a.default_currency, v_validity_unit, v_validity_amount
    FROM public.accounts a WHERE a.id = p_account
    RETURNING * INTO v_quote;
  ELSE
    SELECT * INTO v_quote FROM public.quotes WHERE id = p_quote AND account_id = p_account FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'quote_not_found'; END IF;
    IF v_quote.status NOT IN ('draft', 'issued') THEN RAISE EXCEPTION 'quote_locked'; END IF;
  END IF;

  IF v_conversation IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.conversations c
    WHERE c.id = v_conversation AND c.account_id = p_account AND c.contact_id = v_quote.contact_id) THEN
    RAISE EXCEPTION 'quote_conversation_not_found';
  END IF;

  v_decimals := public.currency_decimals(v_quote.currency);
  SELECT coalesce(jsonb_agg(to_jsonb(l)), '[]'::jsonb) INTO v_old
    FROM public.quote_lines l WHERE l.quote_id = v_quote.id;
  DELETE FROM public.quote_lines WHERE quote_id = v_quote.id;

  FOR v_line IN SELECT value FROM jsonb_array_elements(v_lines) LOOP
    v_qty := (v_line ->> 'quantity')::numeric;
    IF v_qty IS NULL OR v_qty <= 0 OR v_qty > 999999.999 OR v_qty <> round(v_qty, 3) THEN
      RAISE EXCEPTION 'quote_invalid_quantity';
    END IF;
    v_product_id := nullif(v_line ->> 'product_id', '')::uuid;
    v_price := (v_line ->> 'unit_price')::numeric;

    IF v_product_id IS NOT NULL THEN
      -- La misma línea tal como estaba guardada, si estaba.
      SELECT o.value INTO v_prev FROM jsonb_array_elements(v_old) o
        WHERE o.value ->> 'product_id' = v_product_id::text LIMIT 1;
      SELECT * INTO v_product FROM public.products
        WHERE id = v_product_id AND account_id = p_account AND is_active;
      IF FOUND THEN
        IF v_product.currency <> v_quote.currency THEN RAISE EXCEPTION 'quote_currency_mismatch'; END IF;
        v_kept_product := v_product.id;
        v_name := v_product.name;
        v_sku := v_product.sku;
        v_description := v_product.description;
        v_unit := v_product.unit;
        v_list := v_product.unit_price;
        v_price := coalesce(v_price, v_list);
        IF NOT v_can_edit AND v_price <> v_list
           AND (v_prev IS NULL OR v_price <> (v_prev ->> 'unit_price')::numeric) THEN
          RAISE EXCEPTION 'quote_price_locked';
        END IF;
      ELSE
        -- Archivado o borrado después de añadirlo: se conserva la copia.
        IF v_prev IS NULL THEN RAISE EXCEPTION 'quote_product_unavailable'; END IF;
        SELECT id INTO v_kept_product FROM public.products
          WHERE id = v_product_id AND account_id = p_account;
        v_name := v_prev ->> 'name';
        v_sku := v_prev ->> 'sku';
        v_description := v_prev ->> 'description';
        v_unit := coalesce(v_prev ->> 'unit', '');
        v_list := (v_prev ->> 'list_price')::numeric;
        v_price := coalesce(v_price, (v_prev ->> 'unit_price')::numeric);
        IF NOT v_can_edit AND v_price <> (v_prev ->> 'unit_price')::numeric THEN
          RAISE EXCEPTION 'quote_price_locked';
        END IF;
      END IF;
    ELSE
      v_kept_product := NULL;
      v_name := btrim(coalesce(v_line ->> 'name', ''));
      v_sku := NULL;
      v_description := nullif(btrim(coalesce(v_line ->> 'description', '')), '');
      v_unit := btrim(coalesce(v_line ->> 'unit', ''));
      v_list := NULL;
      IF v_price IS NULL OR v_name = '' OR char_length(v_name) > 120
         OR char_length(coalesce(v_description, '')) > 300 OR char_length(v_unit) > 20 THEN
        RAISE EXCEPTION 'quote_invalid_line';
      END IF;
      -- Una línea libre es un precio libre: la pone quien puede, o ya estaba.
      IF NOT v_can_edit AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_old) o
        WHERE o.value ->> 'product_id' IS NULL AND o.value ->> 'name' = v_name
          AND (o.value ->> 'unit_price')::numeric = v_price) THEN
        RAISE EXCEPTION 'quote_price_locked';
      END IF;
    END IF;

    IF v_price < 0 OR v_price > 9999999999.99 OR v_price <> round(v_price, v_decimals) THEN
      RAISE EXCEPTION 'quote_invalid_price';
    END IF;

    INSERT INTO public.quote_lines
      (account_id, quote_id, position, product_id, name, sku, description, unit, quantity, list_price, unit_price)
    VALUES
      (p_account, v_quote.id, v_position, v_kept_product, v_name, v_sku, v_description, v_unit, v_qty, v_list, v_price);
    v_position := v_position + 1;
  END LOOP;

  -- El archivo anterior, si lo había, ya no corresponde: nunca se envió
  -- (estado draft o issued), así que se retira de Storage.
  IF v_quote.file_path IS NOT NULL THEN
    INSERT INTO public.background_jobs (account_id, kind, payload)
    VALUES (p_account, 'storage.delete', jsonb_build_object('paths', jsonb_build_array(v_quote.file_path)));
  END IF;

  UPDATE public.quotes SET
    conversation_id = coalesce(v_conversation, conversation_id),
    note = v_note,
    discount_type = v_discount_type,
    discount_value = v_discount_value,
    validity_unit = v_validity_unit,
    validity_amount = v_validity_amount,
    tax_mode = v_settings.tax_mode,
    tax_label = v_settings.tax_label,
    tax_rate = v_settings.tax_rate,
    status = 'draft',
    file_path = NULL, file_format = NULL, file_bytes = NULL, file_pages = NULL, file_generated_at = NULL,
    revision = revision + 1,
    updated_at = now()
  WHERE id = v_quote.id;

  PERFORM public.recalculate_quote(v_quote.id);

  -- Tope de descuento de quien no cambia precios. No se le exige a un
  -- descuento que ya estaba guardado y no toca.
  IF NOT v_can_edit AND v_discount_type <> 'none'
     AND NOT (p_quote IS NOT NULL AND v_discount_type = v_quote.discount_type
              AND v_discount_value = v_quote.discount_value) THEN
    SELECT round(q.subtotal * v_settings.max_discount_percent / 100, v_decimals) INTO v_cap
      FROM public.quotes q WHERE q.id = v_quote.id;
    IF (SELECT q.discount_total FROM public.quotes q WHERE q.id = v_quote.id) > v_cap THEN
      RAISE EXCEPTION 'quote_discount_limit';
    END IF;
  END IF;

  RETURN v_quote.id;
END;
$$;

-- Deja la cotización lista para generar su archivo: le da número si no lo
-- tiene, fija fecha, vigencia, nombre del cliente y la copia de los ajustes
-- de la empresa, y recalcula. No cambia el estado: lo hace el servidor al
-- adjuntar el archivo (`revision` dice si entre tanto se editó).
--
-- Dos personas a la vez esperan turno en la fila del contador: nunca reciben
-- el mismo número, y si la transacción falla el número no se consume.
CREATE OR REPLACE FUNCTION public.prepare_quote(p_account uuid, p_quote uuid, p_locale text)
RETURNS public.quotes
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v public.quotes%ROWTYPE;
  v_settings public.quote_settings%ROWTYPE;
  v_account public.accounts%ROWTYPE;
  v_number bigint;
  v_lines integer;
  v_valid_until timestamptz;
BEGIN
  SELECT * INTO v FROM public.quotes WHERE id = p_quote AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'quote_not_found'; END IF;
  IF v.status NOT IN ('draft', 'issued') THEN RAISE EXCEPTION 'quote_locked'; END IF;
  SELECT count(*) INTO v_lines FROM public.quote_lines WHERE quote_id = p_quote;
  IF v_lines = 0 THEN RAISE EXCEPTION 'quote_empty'; END IF;

  INSERT INTO public.quote_settings (account_id) VALUES (p_account)
    ON CONFLICT (account_id) DO NOTHING;
  SELECT * INTO v_settings FROM public.quote_settings WHERE account_id = p_account;
  SELECT * INTO v_account FROM public.accounts WHERE id = p_account;

  -- Vigencia (D30). Días: hasta el último segundo del último día en la hora de
  -- la empresa. Horas: desde ahora.
  v_valid_until := CASE v.validity_unit
    WHEN 'hours' THEN now() + make_interval(hours => v.validity_amount)
    ELSE (((now() AT TIME ZONE v_account.timezone)::date + v.validity_amount + 1)::timestamp
          AT TIME ZONE v_account.timezone) - interval '1 second'
  END;

  v_number := v.number;
  IF v_number IS NULL THEN
    INSERT INTO public.quote_counters AS c (account_id, last_number) VALUES (p_account, 1)
    ON CONFLICT (account_id) DO UPDATE SET last_number = c.last_number + 1
    RETURNING c.last_number INTO v_number;
  END IF;

  -- El archivo anterior de una cotización todavía sin enviar deja de valer.
  IF v.file_path IS NOT NULL THEN
    INSERT INTO public.background_jobs (account_id, kind, payload)
    VALUES (p_account, 'storage.delete', jsonb_build_object('paths', jsonb_build_array(v.file_path)));
  END IF;

  UPDATE public.quotes SET
    number = v_number,
    status = 'draft',
    issued_at = now(),
    valid_until = v_valid_until,
    customer_name = (SELECT left(coalesce(nullif(btrim(k.name), ''), k.phone), 120)
                     FROM public.contacts k WHERE k.id = v.contact_id AND k.account_id = p_account),
    tax_mode = v_settings.tax_mode,
    tax_label = v_settings.tax_label,
    tax_rate = v_settings.tax_rate,
    doc_settings = jsonb_build_object(
      'business_name', coalesce(nullif(btrim(v_settings.business_name), ''),
                                nullif(btrim(v_account.brand_name), ''), v_account.name),
      'business_details', v_settings.business_details,
      'footer_text', v_settings.footer_text,
      'logo_url', CASE WHEN v_settings.show_logo THEN v_account.logo_url END,
      'theme', v_account.theme,
      'number_prefix', v_settings.number_prefix,
      'seller_name', (SELECT left(nullif(btrim(p.full_name), ''), 60)
                      FROM public.profiles p
                      WHERE p.user_id = v.created_by AND p.account_id = p_account),
      'seller_label', v_settings.seller_label,
      'validity_unit', v.validity_unit,
      'issued_local', to_char(now() AT TIME ZONE v_account.timezone, 'YYYY-MM-DD"T"HH24:MI'),
      'valid_until_local', to_char(v_valid_until AT TIME ZONE v_account.timezone, 'YYYY-MM-DD"T"HH24:MI'),
      'locale', p_locale),
    file_path = NULL, file_bytes = NULL, file_pages = NULL, file_generated_at = NULL,
    file_format = CASE WHEN v_settings.format = 'pdf' OR v_lines > 15 THEN 'pdf' ELSE 'image' END,
    revision = revision + 1,
    updated_at = now()
  WHERE id = p_quote;

  PERFORM public.recalculate_quote(p_quote);
  SELECT * INTO v FROM public.quotes WHERE id = p_quote;
  RETURN v;
END;
$$;

-- Anota un envío que Meta ya aceptó. La primera vez pasa a `sent` y enlaza
-- el negocio abierto más reciente del contacto, si lo hay.
CREATE OR REPLACE FUNCTION public.mark_quote_sent(
  p_account uuid, p_quote uuid, p_user uuid, p_message uuid
) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Repetir el aviso del mismo mensaje no cuenta dos envíos.
  IF EXISTS (SELECT 1 FROM public.quotes
             WHERE id = p_quote AND account_id = p_account AND last_message_id = p_message) THEN
    RETURN;
  END IF;
  UPDATE public.quotes q SET
    status = CASE WHEN q.status = 'issued' THEN 'sent' ELSE q.status END,
    sent_at = coalesce(q.sent_at, now()),
    sent_by = coalesce(q.sent_by, p_user),
    last_sent_at = now(),
    send_count = q.send_count + 1,
    last_message_id = p_message,
    deal_id = coalesce(q.deal_id, (
      SELECT d.id FROM public.deals d
      WHERE d.account_id = p_account AND d.contact_id = q.contact_id
        AND coalesce(d.status, 'open') NOT IN ('won', 'lost')
      ORDER BY d.updated_at DESC NULLS LAST, d.id LIMIT 1)),
    updated_at = now()
  WHERE q.id = p_quote AND q.account_id = p_account AND q.status IN ('issued', 'sent', 'accepted');
  IF NOT FOUND THEN RAISE EXCEPTION 'quote_not_sendable'; END IF;
END;
$$;

-- Anula. Un borrador sin número no se anula: se borra. Una aceptada se
-- des-acepta primero (así el negocio vuelve a cuadrar).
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
END;
$$;

-- ------------------------------------------------------------
-- 5. Ciclo de los datos
-- ------------------------------------------------------------

-- Al borrar un chat o un contacto: los archivos de sus cotizaciones salen de
-- Storage (el mismo trabajo que usa la 085) y la cotización se queda sin
-- archivo. Con el contacto se van además su nombre y la nota. Quedan número,
-- importes y fechas: la numeración no pierde filas.
CREATE OR REPLACE FUNCTION public.release_quote_files() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_by_contact boolean := TG_TABLE_NAME = 'contacts';
BEGIN
  -- Si se borra la empresa entera, todo se va con ella.
  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = OLD.account_id) THEN RETURN OLD; END IF;

  INSERT INTO public.background_jobs (account_id, kind, payload)
  SELECT OLD.account_id, 'storage.delete', jsonb_build_object('paths', jsonb_agg(path))
  FROM (
    SELECT q.file_path AS path, (row_number() OVER (ORDER BY q.file_path) - 1) / 100 AS batch
    FROM public.quotes q
    WHERE q.account_id = OLD.account_id AND q.file_path IS NOT NULL
      AND ((v_by_contact AND q.contact_id = OLD.id) OR (NOT v_by_contact AND q.conversation_id = OLD.id))
  ) AS files
  GROUP BY batch;

  UPDATE public.quotes q SET
    file_path = NULL, file_bytes = NULL, file_pages = NULL, file_generated_at = NULL,
    status = CASE WHEN q.status = 'issued' THEN 'draft' ELSE q.status END,
    customer_name = CASE WHEN v_by_contact THEN NULL ELSE q.customer_name END,
    note = CASE WHEN v_by_contact THEN NULL ELSE q.note END,
    updated_at = now()
  WHERE q.account_id = OLD.account_id
    AND ((v_by_contact AND q.contact_id = OLD.id) OR (NOT v_by_contact AND q.conversation_id = OLD.id))
    AND (q.file_path IS NOT NULL OR (v_by_contact AND (q.customer_name IS NOT NULL OR q.note IS NOT NULL)));
  RETURN OLD;
END;
$$;

CREATE OR REPLACE TRIGGER release_quote_files
  BEFORE DELETE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.release_quote_files();
CREATE OR REPLACE TRIGGER release_quote_files
  BEFORE DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.release_quote_files();

-- ------------------------------------------------------------
-- Permisos: solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.currency_decimals(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.quote_can_edit_prices(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.recalculate_quote(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_quote_draft(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prepare_quote(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_quote_sent(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.void_quote(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_quote_files() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.currency_decimals(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quote_can_edit_prices(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.recalculate_quote(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_quote_draft(uuid, uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.prepare_quote(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_quote_sent(uuid, uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.void_quote(uuid, uuid, uuid, text) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('103', 'supabase/migrations/103_quotes.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  104_quote_deals.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 104_quote_deals
--
-- De cotización a venta.
--
--   1. Aceptar una cotización enviada crea o actualiza el negocio abierto del
--      contacto: su importe pasa a ser la suma de las cotizaciones aceptadas
--      enlazadas a él.
--   2. Deshacer la aceptación lo recalcula o devuelve el importe anterior.
--   3. `quote_products_note`: resumen de productos de un negocio, para
--      precargar la nota de la venta.
--
-- No cierra negocios: ganar o perder sigue siendo cosa del embudo.
--
-- Se aplica ANTES de desplegar; la aplicación anterior no usa nada de esto.
-- Necesita la migración de cotizaciones. Idempotente. Ejecutar en una
-- transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS deal_previous_value numeric(12,2),
  ADD COLUMN IF NOT EXISTS deal_created boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.quotes.deal_previous_value IS
  'Importe que tenía el negocio justo antes de aceptar esta cotización. Para deshacer.';
COMMENT ON COLUMN public.quotes.deal_created IS
  'El negocio se creó al aceptar esta cotización.';

-- Embudo y etapa donde nace el negocio de una cotización aceptada cuando el
-- contacto no tiene ninguno abierto: el embudo más antiguo de la empresa y, en
-- él, la etapa que hace de Cotizando si los embudos tienen papeles; si no, la
-- primera en la que un negocio puede estar abierto. Pregunta al catálogo si
-- existe `pipeline_stages.role` para valer antes y después de esa columna.
CREATE OR REPLACE FUNCTION public.quote_deal_stage(
  p_account uuid, OUT o_pipeline uuid, OUT o_stage uuid
) LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  SELECT p.id INTO o_pipeline FROM public.pipelines p
    WHERE p.account_id = p_account ORDER BY p.created_at NULLS LAST, p.id LIMIT 1;
  IF o_pipeline IS NULL THEN RETURN; END IF;

  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a
             WHERE a.attrelid = 'public.pipeline_stages'::regclass AND a.attname = 'role' AND NOT a.attisdropped) THEN
    EXECUTE $q$
      SELECT s.id FROM public.pipeline_stages s
      WHERE s.pipeline_id = $1 AND s.role IS DISTINCT FROM 'won' AND s.role IS DISTINCT FROM 'lost'
      ORDER BY (s.role = 'quoting') DESC NULLS LAST, s.position, s.id LIMIT 1
    $q$ INTO o_stage USING o_pipeline;
  ELSE
    SELECT s.id INTO o_stage FROM public.pipeline_stages s
      WHERE s.pipeline_id = o_pipeline ORDER BY s.position, s.id LIMIT 1;
  END IF;
END;
$$;

-- Importe del negocio = suma de sus cotizaciones aceptadas. No toca un negocio
-- cerrado ni mezcla monedas.
CREATE OR REPLACE FUNCTION public.sync_quote_deal(p_account uuid, p_deal uuid) RETURNS void
LANGUAGE sql SET search_path = '' AS $$
  UPDATE public.deals d
  SET value = t.total, currency = t.currency, updated_at = now()
  FROM (
    SELECT sum(q.total) AS total, min(q.currency) AS currency, count(DISTINCT q.currency) AS currencies
    FROM public.quotes q
    WHERE q.account_id = p_account AND q.deal_id = p_deal AND q.status = 'accepted'
  ) t
  WHERE d.id = p_deal AND d.account_id = p_account
    AND coalesce(d.status, 'open') NOT IN ('won', 'lost')
    AND t.currencies = 1 AND t.total <= 9999999999.99;
$$;

-- Resumen «2 × Polo básico M, 1 × Gorra» de las cotizaciones aceptadas de un
-- negocio, hasta 300 caracteres. Corre con la sesión de quien pregunta.
CREATE OR REPLACE FUNCTION public.quote_products_note(p_deal uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT left(string_agg(
    rtrim(to_char(l.quantity, 'FM999999990.999'), '.') || ' × ' || l.name,
    ', ' ORDER BY q.accepted_at, q.id, l.position), 300)
  FROM public.quotes q JOIN public.quote_lines l ON l.quote_id = q.id
  WHERE q.deal_id = p_deal AND q.status = 'accepted';
$$;

-- Acepta una cotización enviada. Repetirla no hace nada. Devuelve:
--   { quote_id, deal_id, deal: ’created’ | ’updated’ | ’currency_mismatch’ |
--     ’no_pipeline’ | ’no_contact’, deal_value, currency }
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
  ELSIF public.currency_code(v_deal.currency) <> v.currency AND v_deal.value <> 0 THEN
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

-- Deshace una aceptación: la cotización vuelve a `sent`. Si su negocio sigue
-- abierto, su importe vuelve a ser la suma de las aceptadas que queden o, si
-- no queda ninguna, el que tenía antes. Con el negocio ya cerrado no se deshace.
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
    END IF;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.quote_deal_stage(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_quote_deal(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.quote_products_note(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.accept_quote(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.unaccept_quote(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_deal_stage(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.sync_quote_deal(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.quote_products_note(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.accept_quote(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.unaccept_quote(uuid, uuid, uuid) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('104', 'supabase/migrations/104_quote_deals.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  105_quote_report.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 105_quote_report
--
-- Informe de cotizaciones por vendedor y moneda: enviadas, aceptadas y sus
-- importes entre dos fechas de la empresa. Corre con la sesión de quien
-- pregunta: ve lo que sus permisos le dejan ver.
--
-- Se aplica ANTES de desplegar. Necesita la migración de cotizaciones y la
-- 084. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- Una cotización cuenta como enviada el día de su primer envío y como
-- aceptada el día en que se aceptó, en la zona horaria de la empresa. Las
-- anuladas no cuentan.
CREATE OR REPLACE FUNCTION public.quote_report(p_from date, p_to date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT s.account_id, s.time_zone FROM public.report_scope() s
  ), days AS (
    SELECT q.sent_by, q.currency, q.total, q.status,
      (q.sent_at AT TIME ZONE me.time_zone)::date AS sent_day,
      (q.accepted_at AT TIME ZONE me.time_zone)::date AS accepted_day
    FROM me JOIN public.quotes q ON q.account_id = me.account_id
    WHERE q.sent_at IS NOT NULL AND q.status <> 'voided'
      AND p_to >= p_from AND p_to - p_from <= 366
  ), grouped AS (
    SELECT d.sent_by AS user_id, d.currency,
      count(*) FILTER (WHERE d.sent_day BETWEEN p_from AND p_to) AS sent,
      coalesce(sum(d.total) FILTER (WHERE d.sent_day BETWEEN p_from AND p_to), 0) AS sent_amount,
      count(*) FILTER (WHERE d.status = 'accepted' AND d.accepted_day BETWEEN p_from AND p_to) AS accepted,
      coalesce(sum(d.total) FILTER (
        WHERE d.status = 'accepted' AND d.accepted_day BETWEEN p_from AND p_to), 0) AS accepted_amount
    FROM days d
    GROUP BY d.sent_by, d.currency
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'user_id', g.user_id, 'currency', g.currency,
    'sent', g.sent, 'sent_amount', g.sent_amount,
    'accepted', g.accepted, 'accepted_amount', g.accepted_amount
  ) ORDER BY g.accepted_amount DESC, g.sent DESC, g.user_id), '[]'::jsonb)
  FROM grouped g
  WHERE g.sent > 0 OR g.accepted > 0;
$$;

REVOKE ALL ON FUNCTION public.quote_report(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_report(date, date) TO authenticated, service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('105', 'supabase/migrations/105_quote_report.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  106_quote_document.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 106_quote_document
--
-- Diseño del documento de cotización y datos que lo completan:
--   1. `quote_settings`: datos de pago del pie (título, hasta tres columnas),
--      cabecera oscura o clara y color del título.
--   2. `quote_sellers`: el nombre con que cada persona firma como asesor en
--      su empresa. Sin fila vale el nombre de su perfil.
--   3. `quotes`: nombre del cliente y del asesor escritos en el cotizador.
--   4. `set_quote_next_number`: la numeración puede empezar o saltar a un
--      número más alto, nunca volver atrás.
--   5. `prepare_quote` copia todo lo anterior en `doc_settings`.
--
-- Se aplica ANTES de desplegar. La aplicación anterior no lee las columnas
-- nuevas y `prepare_quote` le devuelve lo mismo que antes más claves que
-- ignora. Necesita la 103. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Ajustes del documento
-- ------------------------------------------------------------

ALTER TABLE public.quote_settings
  ADD COLUMN IF NOT EXISTS payment_title text,
  ADD COLUMN IF NOT EXISTS payment_blocks jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS doc_header text NOT NULL DEFAULT 'dark',
  ADD COLUMN IF NOT EXISTS doc_accent text;

ALTER TABLE public.quote_settings
  DROP CONSTRAINT IF EXISTS quote_settings_payment_title,
  DROP CONSTRAINT IF EXISTS quote_settings_payment_blocks,
  DROP CONSTRAINT IF EXISTS quote_settings_doc_header,
  DROP CONSTRAINT IF EXISTS quote_settings_doc_accent;
ALTER TABLE public.quote_settings
  ADD CONSTRAINT quote_settings_payment_title
    CHECK (payment_title IS NULL OR char_length(btrim(payment_title)) BETWEEN 1 AND 80),
  ADD CONSTRAINT quote_settings_payment_blocks
    CHECK (jsonb_typeof(payment_blocks) = 'array' AND jsonb_array_length(payment_blocks) <= 3
           AND octet_length(payment_blocks::text) <= 2000),
  ADD CONSTRAINT quote_settings_doc_header CHECK (doc_header IN ('dark', 'light')),
  ADD CONSTRAINT quote_settings_doc_accent
    CHECK (doc_accent IS NULL OR doc_accent ~ '^#[0-9A-Fa-f]{6}$');

COMMENT ON COLUMN public.quote_settings.payment_blocks IS
  'Columnas del pie con los datos de pago: [{"title": "...", "body": "..."}], hasta 3. El servidor valida cada campo.';
COMMENT ON COLUMN public.quote_settings.doc_header IS
  'Cabecera del documento: dark (fondo oscuro, para logos claros) o light.';
COMMENT ON COLUMN public.quote_settings.doc_accent IS
  'Color del título y del total (#RRGGBB). Nulo: el del tema de la empresa.';

-- ------------------------------------------------------------
-- 2. Nombre de asesor de cada persona
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.quote_sellers (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (
    name = btrim(name) AND char_length(name) BETWEEN 1 AND 60 AND name !~ '[[:cntrl:]]'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, user_id)
);
COMMENT ON TABLE public.quote_sellers IS
  'Nombre con que cada persona firma sus cotizaciones. Sin fila, el de su perfil.';

CREATE INDEX IF NOT EXISTS quote_sellers_user_idx ON public.quote_sellers (user_id);

ALTER TABLE public.quote_sellers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.quote_sellers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.quote_sellers TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.quote_sellers TO service_role;
-- Cada persona lee el suyo, en la empresa de su perfil. Escribe el servidor.
DROP POLICY IF EXISTS quote_sellers_select ON public.quote_sellers;
CREATE POLICY quote_sellers_select ON public.quote_sellers FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid())
         AND account_id = (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid())));

-- ------------------------------------------------------------
-- 3. Nombres escritos en el cotizador
-- ------------------------------------------------------------

ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS customer_name_input text,
  ADD COLUMN IF NOT EXISTS seller_name text;
ALTER TABLE public.quotes
  DROP CONSTRAINT IF EXISTS quotes_customer_name_input,
  DROP CONSTRAINT IF EXISTS quotes_seller_name;
ALTER TABLE public.quotes
  ADD CONSTRAINT quotes_customer_name_input CHECK (customer_name_input IS NULL OR (
    customer_name_input = btrim(customer_name_input)
    AND char_length(customer_name_input) BETWEEN 1 AND 120
    AND customer_name_input !~ '[[:cntrl:]]')),
  ADD CONSTRAINT quotes_seller_name CHECK (seller_name IS NULL OR (
    seller_name = btrim(seller_name) AND char_length(seller_name) BETWEEN 1 AND 60
    AND seller_name !~ '[[:cntrl:]]'));
COMMENT ON COLUMN public.quotes.customer_name_input IS
  'Nombre del cliente escrito en el cotizador. Nulo: el del contacto.';
COMMENT ON COLUMN public.quotes.seller_name IS
  'Asesor escrito en el cotizador. Nulo: el guardado de quien la creó o el de su perfil.';

-- ------------------------------------------------------------
-- 4. Próximo número
-- ------------------------------------------------------------

-- Fija el número que recibirá la próxima cotización. Solo hacia arriba: un
-- número ya usado no se repite. Devuelve el próximo número vigente.
CREATE OR REPLACE FUNCTION public.set_quote_next_number(p_account uuid, p_next bigint)
RETURNS bigint
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_last bigint;
BEGIN
  IF p_next IS NULL OR p_next < 1 OR p_next > 99999999 THEN
    RAISE EXCEPTION 'quote_invalid_number';
  END IF;
  INSERT INTO public.quote_counters (account_id, last_number) VALUES (p_account, 0)
    ON CONFLICT (account_id) DO NOTHING;
  SELECT last_number INTO v_last FROM public.quote_counters
    WHERE account_id = p_account FOR UPDATE;
  IF p_next <= v_last THEN RAISE EXCEPTION 'quote_number_used'; END IF;
  UPDATE public.quote_counters SET last_number = p_next - 1 WHERE account_id = p_account;
  RETURN p_next;
END;
$$;
REVOKE ALL ON FUNCTION public.set_quote_next_number(uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_quote_next_number(uuid, bigint) TO service_role;

-- ------------------------------------------------------------
-- 5. prepare_quote con los datos nuevos
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.prepare_quote(p_account uuid, p_quote uuid, p_locale text)
RETURNS public.quotes
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v public.quotes%ROWTYPE;
  v_settings public.quote_settings%ROWTYPE;
  v_account public.accounts%ROWTYPE;
  v_number bigint;
  v_lines integer;
  v_valid_until timestamptz;
BEGIN
  SELECT * INTO v FROM public.quotes WHERE id = p_quote AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'quote_not_found'; END IF;
  IF v.status NOT IN ('draft', 'issued') THEN RAISE EXCEPTION 'quote_locked'; END IF;
  SELECT count(*) INTO v_lines FROM public.quote_lines WHERE quote_id = p_quote;
  IF v_lines = 0 THEN RAISE EXCEPTION 'quote_empty'; END IF;

  INSERT INTO public.quote_settings (account_id) VALUES (p_account)
    ON CONFLICT (account_id) DO NOTHING;
  SELECT * INTO v_settings FROM public.quote_settings WHERE account_id = p_account;
  SELECT * INTO v_account FROM public.accounts WHERE id = p_account;

  -- Vigencia (D30). Días: hasta el último segundo del último día en la hora de
  -- la empresa. Horas: desde ahora.
  v_valid_until := CASE v.validity_unit
    WHEN 'hours' THEN now() + make_interval(hours => v.validity_amount)
    ELSE (((now() AT TIME ZONE v_account.timezone)::date + v.validity_amount + 1)::timestamp
          AT TIME ZONE v_account.timezone) - interval '1 second'
  END;

  v_number := v.number;
  IF v_number IS NULL THEN
    INSERT INTO public.quote_counters AS c (account_id, last_number) VALUES (p_account, 1)
    ON CONFLICT (account_id) DO UPDATE SET last_number = c.last_number + 1
    RETURNING c.last_number INTO v_number;
  END IF;

  -- El archivo anterior de una cotización todavía sin enviar deja de valer.
  IF v.file_path IS NOT NULL THEN
    INSERT INTO public.background_jobs (account_id, kind, payload)
    VALUES (p_account, 'storage.delete', jsonb_build_object('paths', jsonb_build_array(v.file_path)));
  END IF;

  UPDATE public.quotes SET
    number = v_number,
    status = 'draft',
    issued_at = now(),
    valid_until = v_valid_until,
    customer_name = coalesce(v.customer_name_input,
                    (SELECT left(coalesce(nullif(btrim(k.name), ''), k.phone), 120)
                     FROM public.contacts k WHERE k.id = v.contact_id AND k.account_id = p_account)),
    tax_mode = v_settings.tax_mode,
    tax_label = v_settings.tax_label,
    tax_rate = v_settings.tax_rate,
    doc_settings = jsonb_build_object(
      'business_name', coalesce(nullif(btrim(v_settings.business_name), ''),
                                nullif(btrim(v_account.brand_name), ''), v_account.name),
      'business_details', v_settings.business_details,
      'footer_text', v_settings.footer_text,
      'logo_url', CASE WHEN v_settings.show_logo THEN v_account.logo_url END,
      'theme', v_account.theme,
      'number_prefix', v_settings.number_prefix,
      'seller_name', coalesce(
        v.seller_name,
        (SELECT s.name FROM public.quote_sellers s
         WHERE s.account_id = p_account AND s.user_id = v.created_by),
        (SELECT left(nullif(btrim(p.full_name), ''), 60)
         FROM public.profiles p
         WHERE p.user_id = v.created_by AND p.account_id = p_account)),
      'seller_label', v_settings.seller_label,
      'payment_title', v_settings.payment_title,
      'payment_blocks', v_settings.payment_blocks,
      'doc_header', v_settings.doc_header,
      'doc_accent', v_settings.doc_accent,
      'validity_unit', v.validity_unit,
      'issued_local', to_char(now() AT TIME ZONE v_account.timezone, 'YYYY-MM-DD"T"HH24:MI'),
      'valid_until_local', to_char(v_valid_until AT TIME ZONE v_account.timezone, 'YYYY-MM-DD"T"HH24:MI'),
      'locale', p_locale),
    file_path = NULL, file_bytes = NULL, file_pages = NULL, file_generated_at = NULL,
    file_format = CASE WHEN v_settings.format = 'pdf' OR v_lines > 15 THEN 'pdf' ELSE 'image' END,
    revision = revision + 1,
    updated_at = now()
  WHERE id = p_quote;

  PERFORM public.recalculate_quote(p_quote);
  SELECT * INTO v FROM public.quotes WHERE id = p_quote;
  RETURN v;
END;
$$;

INSERT INTO public.schema_release (version, bundle)
VALUES ('106', 'supabase/migrations/106_quote_document.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  107_inbox_archive.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 107_inbox_archive
--
-- Cada persona puede archivar chats: salen de su lista y quedan en
-- «Archivados» hasta que hay un mensaje nuevo, como en WhatsApp.
--
--   1. `conversation_user_state.archived_at`: cuándo lo archivó. Un chat está
--      archivado mientras no haya un mensaje posterior (last_message_at).
--   2. `set_conversation_user_state` gana `p_archived`. Archivar desfija;
--      fijar desarchiva. La versión de tres argumentos se borra: con dos,
--      PostgREST no sabría cuál llamar. Quien llama con tres sigue igual.
--   3. `inbox_user_state` devuelve `archived_at` de lo que sigue archivado.
--   4. `inbox_page`: `p_status = ’archived’` lista lo archivado; los demás
--      filtros lo dejan fuera, salvo una búsqueda en «Todas». Misma firma;
--      sin archivados, devuelve lo mismo que antes.
--
-- Se aplica ANTES de desplegar; la aplicación anterior sigue igual. Necesita
-- la 098. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Columna
-- ------------------------------------------------------------

ALTER TABLE public.conversation_user_state
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

COMMENT ON COLUMN public.conversation_user_state.archived_at IS
  'Cuándo lo archivó. Archivado mientras conversations.last_message_at no sea posterior. Nulo: no archivado.';

-- ------------------------------------------------------------
-- 2. Escribir
-- ------------------------------------------------------------

DROP FUNCTION IF EXISTS public.set_conversation_user_state(uuid, boolean, boolean);

-- NULL en un parámetro: ese dato no cambia. Devuelve la fila, o
-- {"ok": false, "reason": "pin_limit", "limit": 5} si ya hay cinco fijados.
-- Un chat que no existe y uno que no se puede leer dan el mismo error.
CREATE OR REPLACE FUNCTION public.set_conversation_user_state(
  p_conversation_id uuid, p_pinned boolean DEFAULT NULL, p_marked_unread boolean DEFAULT NULL,
  p_archived boolean DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_account uuid;
  v_limit constant integer := 5;
  v_row public.conversation_user_state;
  -- Archivar desfija; fijar desarchiva.
  v_pinned boolean := CASE WHEN p_archived IS TRUE THEN false ELSE p_pinned END;
  v_archived boolean := CASE WHEN p_pinned IS TRUE THEN false ELSE p_archived END;
BEGIN
  IF p_pinned IS NULL AND p_marked_unread IS NULL AND p_archived IS NULL THEN
    RAISE EXCEPTION 'Nothing to change' USING ERRCODE = '22023';
  END IF;
  IF p_pinned IS TRUE AND p_archived IS TRUE THEN
    RAISE EXCEPTION 'Cannot pin and archive' USING ERRCODE = '22023';
  END IF;
  IF v_user IS NOT NULL THEN
    SELECT c.account_id INTO v_account FROM public.conversations c
    WHERE c.id = p_conversation_id
      AND c.account_id = public.permitted_account('conversations.read');
  END IF;
  IF v_account IS NULL THEN
    RAISE EXCEPTION 'Conversation not available' USING ERRCODE = '42501';
  END IF;

  -- Dos dispositivos a la vez: el límite se cuenta de uno en uno.
  PERFORM pg_advisory_xact_lock(hashtextextended('conversation_user_state:' || v_user, 0));

  IF v_pinned IS TRUE
    AND NOT EXISTS (SELECT 1 FROM public.conversation_user_state s
      WHERE s.user_id = v_user AND s.conversation_id = p_conversation_id AND s.pinned_at IS NOT NULL)
    AND (SELECT count(*) FROM public.conversation_user_state s
      WHERE s.user_id = v_user AND s.account_id = v_account AND s.pinned_at IS NOT NULL) >= v_limit
  THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'pin_limit', 'limit', v_limit);
  END IF;

  INSERT INTO public.conversation_user_state AS s
    (account_id, user_id, conversation_id, pinned_at, marked_unread_at, archived_at)
  VALUES (v_account, v_user, p_conversation_id,
    CASE WHEN v_pinned IS TRUE THEN now() END,
    CASE WHEN p_marked_unread IS TRUE THEN now() END,
    CASE WHEN v_archived IS TRUE THEN now() END)
  ON CONFLICT (user_id, conversation_id) DO UPDATE SET
    account_id = EXCLUDED.account_id,
    -- Fijar otra vez lo ya fijado no lo mueve de sitio.
    pinned_at = CASE WHEN v_pinned IS NULL THEN s.pinned_at
      WHEN v_pinned THEN coalesce(s.pinned_at, now()) END,
    marked_unread_at = CASE WHEN p_marked_unread IS NULL THEN s.marked_unread_at
      WHEN p_marked_unread THEN now() END,
    -- Archivar otra vez empieza de nuevo: lo que llegó antes ya se vio.
    archived_at = CASE WHEN v_archived IS NULL THEN s.archived_at
      WHEN v_archived THEN now() END,
    updated_at = clock_timestamp()
  RETURNING s.* INTO v_row;

  RETURN jsonb_build_object('ok', true,
    'conversation_id', v_row.conversation_id, 'pinned_at', v_row.pinned_at,
    'marked_unread_at', v_row.marked_unread_at, 'archived_at', v_row.archived_at,
    'updated_at', v_row.updated_at);
END;
$$;

-- ------------------------------------------------------------
-- 3. Leer
-- ------------------------------------------------------------

-- Todo lo que quien pregunta tiene fijado, marcado o archivado. Lo archivado
-- que ya recibió un mensaje no viaja: dejó de estarlo.
CREATE OR REPLACE FUNCTION public.inbox_user_state() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('at', now(), 'rows', coalesce(jsonb_agg(jsonb_build_object(
      'conversation_id', s.conversation_id, 'pinned_at', s.pinned_at,
      'marked_unread_at', s.marked_unread_at, 'archived_at', s.archived_at,
      'updated_at', s.updated_at)
    ORDER BY s.conversation_id), '[]'::jsonb))
  FROM public.conversation_user_state s
  JOIN public.conversations c ON c.id = s.conversation_id
  WHERE s.user_id = (SELECT auth.uid())
    AND s.account_id = (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid()))
    AND (s.pinned_at IS NOT NULL OR s.marked_unread_at IS NOT NULL
      OR (s.archived_at IS NOT NULL AND (c.last_message_at IS NULL OR c.last_message_at <= s.archived_at)));
$$;

-- ------------------------------------------------------------
-- 4. La lista. Igual que en la 098 salvo el filtro de archivados, en las dos
-- ramas. El orden y el cursor no cambian.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.inbox_page(
  p_status text DEFAULT 'all', p_queue text DEFAULT 'all', p_search text DEFAULT NULL,
  p_tag_ids uuid[] DEFAULT NULL, p_company text DEFAULT NULL, p_unreplied boolean DEFAULT false,
  p_oldest_first boolean DEFAULT false, p_cursor_at timestamptz DEFAULT NULL, p_cursor_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 100
) RETURNS SETOF public.conversations
LANGUAGE plpgsql STABLE ROWS 100 SET search_path = '' SET plan_cache_mode = 'force_custom_plan' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_account uuid := (SELECT p.account_id FROM public.profiles p WHERE p.user_id = v_user);
  -- Lo escrito es texto: sus comodines se buscan tal cual.
  v_like text := '%' || regexp_replace(nullif(btrim(p_search), ''), '([\\%_])', '\\\1', 'g') || '%';
  v_limit integer := least(greatest(p_limit, 1), 500);
BEGIN
  IF p_oldest_first THEN
    RETURN QUERY SELECT c.* FROM public.conversations c
    WHERE c.account_id = v_account
      AND (p_cursor_id IS NULL
        OR (p_cursor_at IS NULL AND (c.last_message_at IS NOT NULL OR c.id > p_cursor_id))
        OR (p_cursor_at IS NOT NULL AND (c.last_message_at, c.id) > (p_cursor_at, p_cursor_id)))
      AND (p_status IN ('all', 'archived')
        OR (p_status = 'unread' AND (c.unread_count > 0 OR EXISTS (
          SELECT 1 FROM public.conversation_user_state s
          WHERE s.conversation_id = c.id AND s.user_id = v_user AND s.marked_unread_at IS NOT NULL)))
        OR (p_status = 'snoozed' AND c.status = 'pending' AND c.snoozed_until IS NOT NULL) OR c.status = p_status)
      -- Lo que archivó quien pregunta, sin mensajes desde entonces, solo sale
      -- en «Archivados» o al buscar en «Todas».
      AND CASE WHEN p_status = 'archived' THEN EXISTS (
          SELECT 1 FROM public.conversation_user_state s
          WHERE s.conversation_id = c.id AND s.user_id = v_user AND s.archived_at IS NOT NULL
            AND (c.last_message_at IS NULL OR c.last_message_at <= s.archived_at))
        WHEN p_status = 'all' AND v_like IS NOT NULL THEN true
        ELSE NOT EXISTS (
          SELECT 1 FROM public.conversation_user_state s
          WHERE s.conversation_id = c.id AND s.user_id = v_user AND s.archived_at IS NOT NULL
            AND (c.last_message_at IS NULL OR c.last_message_at <= s.archived_at)) END
      AND (p_queue = 'all' OR (p_queue = 'mine' AND c.assigned_agent_id = v_user)
        OR (p_queue = 'unassigned' AND c.assigned_agent_id IS NULL)
        OR (p_queue = 'team' AND c.assigned_agent_id <> v_user)
        OR (p_queue = 'ai' AND c.assigned_agent_id IS NULL AND NOT c.ai_autoreply_disabled AND c.status = 'open'))
      AND (NOT p_unreplied OR c.last_inbox_sender = 'customer')
      AND (p_tag_ids IS NULL OR c.contact_id IN (SELECT t.contact_id FROM public.contact_tags t WHERE t.tag_id = ANY (p_tag_ids)))
      AND (p_company IS NULL OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND btrim(k.company) = p_company))
      AND (v_like IS NULL OR c.last_message_text ILIKE v_like OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND (k.name ILIKE v_like OR k.phone ILIKE v_like)))
    ORDER BY c.last_message_at NULLS FIRST, c.id LIMIT v_limit;
  ELSE
    RETURN QUERY SELECT c.* FROM public.conversations c
    WHERE c.account_id = v_account
      AND (p_cursor_id IS NULL
        OR (p_cursor_at IS NULL AND c.last_message_at IS NULL AND c.id < p_cursor_id)
        OR (p_cursor_at IS NOT NULL AND (c.last_message_at IS NULL OR (c.last_message_at, c.id) < (p_cursor_at, p_cursor_id))))
      AND (p_status IN ('all', 'archived')
        OR (p_status = 'unread' AND (c.unread_count > 0 OR EXISTS (
          SELECT 1 FROM public.conversation_user_state s
          WHERE s.conversation_id = c.id AND s.user_id = v_user AND s.marked_unread_at IS NOT NULL)))
        OR (p_status = 'snoozed' AND c.status = 'pending' AND c.snoozed_until IS NOT NULL) OR c.status = p_status)
      -- Lo que archivó quien pregunta, sin mensajes desde entonces, solo sale
      -- en «Archivados» o al buscar en «Todas».
      AND CASE WHEN p_status = 'archived' THEN EXISTS (
          SELECT 1 FROM public.conversation_user_state s
          WHERE s.conversation_id = c.id AND s.user_id = v_user AND s.archived_at IS NOT NULL
            AND (c.last_message_at IS NULL OR c.last_message_at <= s.archived_at))
        WHEN p_status = 'all' AND v_like IS NOT NULL THEN true
        ELSE NOT EXISTS (
          SELECT 1 FROM public.conversation_user_state s
          WHERE s.conversation_id = c.id AND s.user_id = v_user AND s.archived_at IS NOT NULL
            AND (c.last_message_at IS NULL OR c.last_message_at <= s.archived_at)) END
      AND (p_queue = 'all' OR (p_queue = 'mine' AND c.assigned_agent_id = v_user)
        OR (p_queue = 'unassigned' AND c.assigned_agent_id IS NULL)
        OR (p_queue = 'team' AND c.assigned_agent_id <> v_user)
        OR (p_queue = 'ai' AND c.assigned_agent_id IS NULL AND NOT c.ai_autoreply_disabled AND c.status = 'open'))
      AND (NOT p_unreplied OR c.last_inbox_sender = 'customer')
      AND (p_tag_ids IS NULL OR c.contact_id IN (SELECT t.contact_id FROM public.contact_tags t WHERE t.tag_id = ANY (p_tag_ids)))
      AND (p_company IS NULL OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND btrim(k.company) = p_company))
      AND (v_like IS NULL OR c.last_message_text ILIKE v_like OR c.contact_id IN (
        SELECT k.id FROM public.contacts k WHERE k.account_id = v_account AND (k.name ILIKE v_like OR k.phone ILIKE v_like)))
    ORDER BY c.last_message_at DESC NULLS LAST, c.id DESC LIMIT v_limit;
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 5. Permisos de ejecución
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.set_conversation_user_state(uuid, boolean, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_conversation_user_state(uuid, boolean, boolean, boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.inbox_user_state() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inbox_user_state() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.inbox_page(text, text, text, uuid[], text, boolean, boolean, timestamptz, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inbox_page(text, text, text, uuid[], text, boolean, boolean, timestamptz, uuid, integer)
  TO authenticated, service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('107', 'supabase/migrations/107_inbox_archive.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  108_deal_history_contact_text.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 108_deal_history_contact_text
--
-- Al borrar un contacto, el texto libre del cierre de sus negocios (qué se
-- vendió y el detalle del motivo de pérdida) se va con él (094, plan 05).
-- La 094 lo vacía en `deals`; esta lo vacía también en el historial
-- (`deal_transitions.previous`), donde cada cierre, reapertura o deshacer
-- guarda cómo estaba el negocio.
--
--   1. `clear_deal_transition_text`: antes de borrar el contacto, deja a
--      nulo `products_note` y `lost_reason_note` en el historial de sus
--      negocios. El resto del historial no cambia: deshacer y los informes
--      lo siguen usando, y deshacer devuelve el texto vacío, como ya está
--      el negocio.
--
-- Solo actúa sobre contactos que se borren desde ahora. Se aplica ANTES de
-- desplegar; la aplicación no cambia. Necesita la 094. Idempotente.
-- Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.clear_deal_transition_text() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Al borrar la empresa entera, el historial cae con ella.
  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = OLD.account_id) THEN RETURN OLD; END IF;

  UPDATE public.deal_transitions t
    SET previous = t.previous || jsonb_build_object('products_note', NULL, 'lost_reason_note', NULL)
    WHERE t.account_id = OLD.account_id
      AND t.deal_id IN (
        SELECT d.id FROM public.deals d WHERE d.account_id = OLD.account_id AND d.contact_id = OLD.id
      )
      AND (t.previous ->> 'products_note' IS NOT NULL OR t.previous ->> 'lost_reason_note' IS NOT NULL);
  RETURN OLD;
END;
$$;

CREATE OR REPLACE TRIGGER clear_deal_transition_text BEFORE DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.clear_deal_transition_text();

REVOKE ALL ON FUNCTION public.clear_deal_transition_text() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('108', 'supabase/migrations/108_deal_history_contact_text.sql')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ############################################################
-- ##  109_quoted_deal_value.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 109_quoted_deal_value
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
VALUES ('109', 'supabase/migrations/109_quoted_deal_value.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  PERMISOS POR DEFECTO: DEJARLOS COMO ESTABAN
-- ############################################################
DO $grants$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY string_to_array(current_setting('wacrm.closed_default_grants', true), ',') LOOP
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM %I', r);
  END LOOP;
END
$grants$;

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
  ('001', 'docs/deploy/full-install.sql'),
  ('002', 'docs/deploy/full-install.sql'),
  ('003', 'docs/deploy/full-install.sql'),
  ('004', 'docs/deploy/full-install.sql'),
  ('005', 'docs/deploy/full-install.sql'),
  ('006', 'docs/deploy/full-install.sql'),
  ('007', 'docs/deploy/full-install.sql'),
  ('008', 'docs/deploy/full-install.sql'),
  ('009', 'docs/deploy/full-install.sql'),
  ('010', 'docs/deploy/full-install.sql'),
  ('011', 'docs/deploy/full-install.sql'),
  ('012', 'docs/deploy/full-install.sql'),
  ('013', 'docs/deploy/full-install.sql'),
  ('014', 'docs/deploy/full-install.sql'),
  ('015', 'docs/deploy/full-install.sql'),
  ('016', 'docs/deploy/full-install.sql'),
  ('017', 'docs/deploy/full-install.sql'),
  ('018', 'docs/deploy/full-install.sql'),
  ('019', 'docs/deploy/full-install.sql'),
  ('020', 'docs/deploy/full-install.sql'),
  ('021', 'docs/deploy/full-install.sql'),
  ('022', 'docs/deploy/full-install.sql'),
  ('023', 'docs/deploy/full-install.sql'),
  ('024', 'docs/deploy/full-install.sql'),
  ('025', 'docs/deploy/full-install.sql'),
  ('026', 'docs/deploy/full-install.sql'),
  ('027', 'docs/deploy/full-install.sql'),
  ('028', 'docs/deploy/full-install.sql'),
  ('029', 'docs/deploy/full-install.sql'),
  ('030', 'docs/deploy/full-install.sql'),
  ('031', 'docs/deploy/full-install.sql'),
  ('032', 'docs/deploy/full-install.sql'),
  ('033', 'docs/deploy/full-install.sql'),
  ('034', 'docs/deploy/full-install.sql'),
  ('035', 'docs/deploy/full-install.sql'),
  ('036', 'docs/deploy/full-install.sql'),
  ('037', 'docs/deploy/full-install.sql'),
  ('038', 'docs/deploy/full-install.sql'),
  ('039', 'docs/deploy/full-install.sql'),
  ('040', 'docs/deploy/full-install.sql'),
  ('041', 'docs/deploy/full-install.sql'),
  ('042', 'docs/deploy/full-install.sql'),
  ('043', 'docs/deploy/full-install.sql'),
  ('044', 'docs/deploy/full-install.sql'),
  ('045', 'docs/deploy/full-install.sql'),
  ('046', 'docs/deploy/full-install.sql'),
  ('047', 'docs/deploy/full-install.sql'),
  ('048', 'docs/deploy/full-install.sql'),
  ('049', 'docs/deploy/full-install.sql'),
  ('050', 'docs/deploy/full-install.sql'),
  ('051', 'docs/deploy/full-install.sql'),
  ('052', 'docs/deploy/full-install.sql'),
  ('053', 'docs/deploy/full-install.sql'),
  ('054', 'docs/deploy/full-install.sql'),
  ('055', 'docs/deploy/full-install.sql'),
  ('056', 'docs/deploy/full-install.sql'),
  ('057', 'docs/deploy/full-install.sql'),
  ('058', 'docs/deploy/full-install.sql'),
  ('059', 'docs/deploy/full-install.sql'),
  ('060', 'docs/deploy/full-install.sql'),
  ('061', 'docs/deploy/full-install.sql'),
  ('062', 'docs/deploy/full-install.sql'),
  ('063', 'docs/deploy/full-install.sql'),
  ('064', 'docs/deploy/full-install.sql'),
  ('065', 'docs/deploy/full-install.sql'),
  ('066', 'docs/deploy/full-install.sql'),
  ('067', 'docs/deploy/full-install.sql'),
  ('068', 'docs/deploy/full-install.sql'),
  ('069', 'docs/deploy/full-install.sql'),
  ('070', 'docs/deploy/full-install.sql'),
  ('071', 'docs/deploy/full-install.sql'),
  ('072', 'docs/deploy/full-install.sql'),
  ('073', 'docs/deploy/full-install.sql'),
  ('074', 'docs/deploy/full-install.sql'),
  ('075', 'docs/deploy/full-install.sql'),
  ('076', 'docs/deploy/full-install.sql'),
  ('077', 'docs/deploy/full-install.sql'),
  ('078', 'docs/deploy/full-install.sql'),
  ('079', 'docs/deploy/full-install.sql'),
  ('080', 'docs/deploy/full-install.sql'),
  ('081', 'docs/deploy/full-install.sql'),
  ('082', 'docs/deploy/full-install.sql'),
  ('083', 'docs/deploy/full-install.sql'),
  ('084', 'docs/deploy/full-install.sql'),
  ('085', 'docs/deploy/full-install.sql'),
  ('086', 'docs/deploy/full-install.sql'),
  ('087', 'docs/deploy/full-install.sql'),
  ('088', 'docs/deploy/full-install.sql'),
  ('089', 'docs/deploy/full-install.sql'),
  ('090', 'docs/deploy/full-install.sql'),
  ('091', 'docs/deploy/full-install.sql'),
  ('092', 'docs/deploy/full-install.sql'),
  ('093', 'docs/deploy/full-install.sql'),
  ('094', 'docs/deploy/full-install.sql'),
  ('095', 'docs/deploy/full-install.sql'),
  ('096', 'docs/deploy/full-install.sql'),
  ('097', 'docs/deploy/full-install.sql'),
  ('098', 'docs/deploy/full-install.sql'),
  ('099', 'docs/deploy/full-install.sql'),
  ('100', 'docs/deploy/full-install.sql'),
  ('101', 'docs/deploy/full-install.sql'),
  ('102', 'docs/deploy/full-install.sql'),
  ('103', 'docs/deploy/full-install.sql'),
  ('104', 'docs/deploy/full-install.sql'),
  ('105', 'docs/deploy/full-install.sql'),
  ('106', 'docs/deploy/full-install.sql'),
  ('107', 'docs/deploy/full-install.sql'),
  ('108', 'docs/deploy/full-install.sql'),
  ('109', 'docs/deploy/full-install.sql')
ON CONFLICT (version) DO NOTHING;
SELECT
  EXISTS (SELECT 1 FROM public.schema_release WHERE version = '089') AS registrada,
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.call_transcript_archive'::regclass) AS aislamiento,
  NOT has_table_privilege('authenticated','public.call_transcript_archive','SELECT') AND
  NOT has_table_privilege('anon','public.call_transcript_archive','SELECT') AS archivo_privado,
  NOT has_function_privilege('authenticated','public.erase_call_document(uuid,uuid)','EXECUTE') AND
  NOT has_function_privilege('anon','public.erase_call_document(uuid,uuid)','EXECUTE') AS borrado_privado,
  EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.call_transcripts'::regclass
    AND tgname = 'archive_call_document' AND tgenabled = 'O') AS captura,
  position('USER_INITIATED' IN pg_get_functiondef('public.opt_in_call_transcription(uuid,uuid,uuid)'::regprocedure)) > 0 AS solo_entrantes,
  NOT EXISTS (SELECT FROM public.call_transcripts WHERE summary_state = 'pending') AS sin_resumenes_pendientes;
