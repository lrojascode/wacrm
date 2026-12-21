-- ============================================================
-- CRM — menciones en notas internas
-- Migration 099.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/note-mentions.sql 099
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
  ('099', 'docs/deploy/note-mentions.sql')
ON CONFLICT (version) DO NOTHING;
