-- ============================================================
-- CRM — busqueda en mensajes
-- Migration 092.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/message-search.sql 092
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
  ('092', 'docs/deploy/message-search.sql')
ON CONFLICT (version) DO NOTHING;
