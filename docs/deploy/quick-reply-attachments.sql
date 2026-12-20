-- ============================================================
-- CRM — respuestas rapidas: adjuntos
-- Migration 095.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/quick-reply-attachments.sql 095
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
  ('095', 'docs/deploy/quick-reply-attachments.sql')
ON CONFLICT (version) DO NOTHING;
