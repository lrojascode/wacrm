-- ============================================================
-- CRM — chats fijados y marca de no leído
-- Migration 098.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/inbox-pin-and-unread-mark.sql 098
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
  ('098', 'docs/deploy/inbox-pin-and-unread-mark.sql')
ON CONFLICT (version) DO NOTHING;
