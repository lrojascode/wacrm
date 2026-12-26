-- ============================================================
-- CRM — inbound media
-- Migration 111.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/inbound-media.sql 111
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
-- ##  111_inbound_media.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 111_inbound_media
--
-- Los archivos que manda un cliente se copian a un almacén S3 privado: Meta
-- los conserva pocos días.
--
--   1. `accounts.media_limit_bytes`: parte del espacio de cada empresa.
--   2. `inbound_media`: una fila por mensaje con archivo.
--   3. Al guardar el mensaje se apunta la copia pendiente y su trabajo.
--   4. Al borrar el mensaje se encarga el borrado del archivo.
--   5. `accounts.save_inbound_media`: cada empresa puede dejar de guardar.
--   6. El espacio se reserva antes de subir: lo guardado no pasa del tope.
--
-- Origen: upstream 039_inbound_media_mirror, con otro diseño.
-- Se aplica ANTES de desplegar; la aplicación anterior sigue igual y los
-- trabajos esperan al código nuevo. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Ajustes por empresa
-- ------------------------------------------------------------

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS save_inbound_media boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS media_limit_bytes bigint CHECK (media_limit_bytes > 0);

-- Las que ya existen quedan sin límite propio hasta fijarlo; las nuevas nacen
-- con 1 GB, para que ninguna ocupe el espacio de las demás.
ALTER TABLE public.accounts ALTER COLUMN media_limit_bytes SET DEFAULT 1000000000;

COMMENT ON COLUMN public.accounts.save_inbound_media IS
  'Copiar los archivos que mandan los clientes. Lo cambia el servidor.';
COMMENT ON COLUMN public.accounts.media_limit_bytes IS
  'Espacio máximo de sus archivos recibidos. NULL: solo el tope de la instalación. Lo fija quien la opera.';

-- ------------------------------------------------------------
-- 2. Tabla
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.inbound_media (
  message_id uuid PRIMARY KEY REFERENCES public.messages(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  media_id text NOT NULL CHECK (char_length(media_id) BETWEEN 1 AND 128),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'stored', 'too_large', 'expired', 'full')),
  content_type text,
  bytes bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  stored_at timestamptz,
  CONSTRAINT inbound_media_stored CHECK (
    status <> 'stored'
    OR (content_type IS NOT NULL AND bytes IS NOT NULL AND stored_at IS NOT NULL)
  )
);

COMMENT ON TABLE public.inbound_media IS
  'Copia de cada archivo recibido, en account-<empresa>/<message_id> del almacén S3. Solo el servidor.';
COMMENT ON COLUMN public.inbound_media.bytes IS
  'En `pending`, el espacio reservado para subirlo; en `stored`, lo que ocupa.';

CREATE INDEX IF NOT EXISTS idx_inbound_media_lookup
  ON public.inbound_media (account_id, media_id);
-- Lo que cuenta para el tope, sin leer la tabla.
CREATE INDEX IF NOT EXISTS idx_inbound_media_space
  ON public.inbound_media (account_id) INCLUDE (bytes)
  WHERE status IN ('pending', 'stored');

ALTER TABLE public.inbound_media ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inbound_media FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.inbound_media TO service_role;

-- ------------------------------------------------------------
-- 3. Apuntar la copia
-- ------------------------------------------------------------

-- Devuelve si la apuntó. La fila y su trabajo van juntos.
CREATE OR REPLACE FUNCTION public.queue_inbound_media(p_message uuid, p_account uuid, p_media_url text)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_media text := substring(p_media_url FROM '^/api/whatsapp/media/([a-zA-Z0-9_-]{1,128})$');
BEGIN
  IF v_media IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.accounts WHERE id = p_account AND save_inbound_media
  ) THEN RETURN false; END IF;

  INSERT INTO public.inbound_media (message_id, account_id, media_id)
    VALUES (p_message, p_account, v_media)
    ON CONFLICT (message_id) DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;

  INSERT INTO public.background_jobs (account_id, kind, payload, dedupe_key)
    VALUES (p_account, 'media.save', jsonb_build_object('message', p_message), p_message::text)
    ON CONFLICT (account_id, kind, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.message_inbound_media()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.queue_inbound_media(NEW.id, c.account_id, NEW.media_url)
    FROM public.conversations c WHERE c.id = NEW.conversation_id;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- El mensaje importa más que la copia: la tarea diaria la vuelve a apuntar.
  RAISE WARNING 'inbound_media not queued: %', SQLSTATE;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER message_inbound_media
  AFTER INSERT ON public.messages
  FOR EACH ROW
  WHEN (NEW.sender_type = 'customer' AND NEW.media_url LIKE '/api/whatsapp/media/%')
  EXECUTE FUNCTION public.message_inbound_media();

-- Lo que Meta aún conserva y no está apuntado, primero lo que antes caduca.
CREATE OR REPLACE FUNCTION public.queue_recent_inbound_media(
  p_account uuid DEFAULT NULL, p_limit integer DEFAULT 5000
) RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_row record;
  v_count integer := 0;
BEGIN
  FOR v_row IN
    SELECT m.id, m.media_url, c.account_id
    FROM public.messages m
    JOIN public.conversations c ON c.id = m.conversation_id
    JOIN public.accounts a ON a.id = c.account_id AND a.save_inbound_media
    WHERE m.created_at > now() - interval '7 days'
      AND m.sender_type = 'customer'
      AND m.media_url LIKE '/api/whatsapp/media/%'
      AND (p_account IS NULL OR c.account_id = p_account)
      AND NOT EXISTS (SELECT 1 FROM public.inbound_media i WHERE i.message_id = m.id)
    ORDER BY m.created_at
    LIMIT p_limit
  LOOP
    IF public.queue_inbound_media(v_row.id, v_row.account_id, v_row.media_url) THEN
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$;

-- ------------------------------------------------------------
-- 4. Borrar el archivo con el mensaje
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.release_inbound_media()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Aunque no conste guardado: pudo subirse sin llegar a anotarse. Si se
  -- borra la empresa entera, su cola se va con ella.
  INSERT INTO public.background_jobs (account_id, kind, payload)
    SELECT id, 'media.delete', jsonb_build_object('message', OLD.message_id)
    FROM public.accounts WHERE id = OLD.account_id;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER release_inbound_media
  AFTER DELETE ON public.inbound_media
  FOR EACH ROW EXECUTE FUNCTION public.release_inbound_media();

-- ------------------------------------------------------------
-- 5. Cuánto ocupa
-- ------------------------------------------------------------

-- `others_bytes`: lo que ocupan las demás empresas, para calcular el hueco.
-- `not_saved`: los que no cupieron en los últimos 30 días.
CREATE OR REPLACE FUNCTION public.inbound_media_usage(p_account uuid)
RETURNS TABLE (files bigint, bytes bigint, others_bytes bigint, not_saved bigint)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT count(*) FILTER (WHERE i.account_id = p_account AND i.status = 'stored'),
    coalesce(sum(i.bytes) FILTER (WHERE i.account_id = p_account AND i.status IN ('pending', 'stored')), 0)::bigint,
    coalesce(sum(i.bytes) FILTER (WHERE i.account_id <> p_account AND i.status IN ('pending', 'stored')), 0)::bigint,
    count(*) FILTER (WHERE i.account_id = p_account AND i.status = 'full' AND i.created_at > now() - interval '30 days')
  FROM public.inbound_media i;
$$;

-- ------------------------------------------------------------
-- 6. Reservar espacio
-- ------------------------------------------------------------

-- ’ok’: puede subirse. ’full’: no cabe, y queda apuntado. ’gone’: el mensaje
-- se borró o ya no está pendiente. Repetirla para el mismo mensaje no suma.
CREATE OR REPLACE FUNCTION public.reserve_inbound_media(
  p_account uuid, p_message uuid, p_bytes bigint, p_total bigint
) RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_total bigint;
  v_account bigint;
  v_limit bigint;
BEGIN
  IF p_bytes IS NULL OR p_bytes <= 0 OR p_total IS NULL OR p_total <= 0 THEN
    RAISE EXCEPTION 'invalid size' USING ERRCODE = '22023';
  END IF;
  -- De una en una: dos subidas a la vez no ocupan el mismo hueco.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('inbound_media_space', 0));

  SELECT coalesce(sum(i.bytes), 0), coalesce(sum(i.bytes) FILTER (WHERE i.account_id = p_account), 0)
    INTO v_total, v_account
    FROM public.inbound_media i
    WHERE i.status IN ('pending', 'stored') AND i.message_id <> p_message;
  SELECT a.media_limit_bytes INTO v_limit FROM public.accounts a WHERE a.id = p_account;

  IF v_total + p_bytes > p_total OR v_account + p_bytes > v_limit THEN
    UPDATE public.inbound_media SET status = 'full', bytes = NULL
      WHERE message_id = p_message AND account_id = p_account AND status = 'pending';
    RETURN CASE WHEN FOUND THEN 'full' ELSE 'gone' END;
  END IF;
  UPDATE public.inbound_media SET bytes = p_bytes
    WHERE message_id = p_message AND account_id = p_account AND status = 'pending';
  RETURN CASE WHEN FOUND THEN 'ok' ELSE 'gone' END;
END;
$$;

-- ------------------------------------------------------------
-- Permisos: solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.queue_inbound_media(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.message_inbound_media() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.queue_recent_inbound_media(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_inbound_media() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inbound_media_usage(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_inbound_media(uuid, uuid, bigint, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_inbound_media(uuid, uuid, bigint, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.queue_inbound_media(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.queue_recent_inbound_media(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.inbound_media_usage(uuid) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('111', 'supabase/migrations/111_inbound_media.sql')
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
  ('111', 'docs/deploy/inbound-media.sql')
ON CONFLICT (version) DO NOTHING;
