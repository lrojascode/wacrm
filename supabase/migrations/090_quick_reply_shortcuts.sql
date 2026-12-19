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
