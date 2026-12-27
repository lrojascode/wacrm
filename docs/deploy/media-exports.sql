-- ============================================================
-- CRM — media exports
-- Migration 114.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/media-exports.sql 114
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
-- ##  114_media_exports.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 114_media_exports
--
-- Descarga por partes de los archivos recibidos.
--
--   1. `media_exports`: una fila por parte. Solo una sin confirmar por empresa.
--   2. `inbound_media.export_id` y `exported_at`: en qué parte va cada
--      archivo y desde cuándo consta que la empresa tiene su copia.
--
-- Se aplica ANTES de desplegar. Solo añade. Idempotente. Ejecutar en una
-- transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.media_exports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  confirmed_at timestamptz,
  CONSTRAINT media_exports_order CHECK (confirmed_at IS NULL OR delivered_at IS NOT NULL)
);

COMMENT ON TABLE public.media_exports IS
  'Partes descargables de los archivos recibidos. Solo el servidor.';

CREATE UNIQUE INDEX IF NOT EXISTS media_exports_one_open
  ON public.media_exports (account_id) WHERE confirmed_at IS NULL;

ALTER TABLE public.media_exports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.media_exports FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.media_exports TO service_role;

ALTER TABLE public.inbound_media
  ADD COLUMN IF NOT EXISTS export_id uuid REFERENCES public.media_exports(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS exported_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_inbound_media_export
  ON public.inbound_media (export_id) WHERE export_id IS NOT NULL;

-- La parte abierta o una nueva con lo más antiguo sin descargar. NULL: no
-- queda nada. Un archivo mayor que la parte va solo.
CREATE OR REPLACE FUNCTION public.open_media_export(p_account uuid, p_actor uuid, p_max_bytes bigint)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('media_export:' || p_account::text, 0));

  SELECT e.id INTO v_id FROM public.media_exports e
    WHERE e.account_id = p_account AND e.confirmed_at IS NULL;
  IF v_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.inbound_media i WHERE i.export_id = v_id AND i.status = 'stored') THEN
      RETURN v_id;
    END IF;
    -- Sus chats se borraron: no queda nada que descargar en ella.
    DELETE FROM public.media_exports WHERE id = v_id;
  END IF;

  INSERT INTO public.media_exports (account_id, created_by) VALUES (p_account, p_actor) RETURNING id INTO v_id;

  WITH queue AS (
    SELECT i.message_id,
      row_number() OVER w AS n,
      sum(i.bytes) OVER w AS running
    FROM public.inbound_media i
    JOIN public.messages m ON m.id = i.message_id
    WHERE i.account_id = p_account AND i.status = 'stored' AND i.exported_at IS NULL
    WINDOW w AS (ORDER BY m.created_at, i.message_id ROWS UNBOUNDED PRECEDING)
  )
  UPDATE public.inbound_media i SET export_id = v_id
    FROM queue q
    WHERE q.message_id = i.message_id AND (q.n = 1 OR (q.running <= p_max_bytes AND q.n <= 5000));

  IF NOT FOUND THEN
    DELETE FROM public.media_exports WHERE id = v_id;
    RETURN NULL;
  END IF;
  RETURN v_id;
END;
$$;

-- Cuántos archivos quedan confirmados. NULL: la parte no existe, o nunca se
-- terminó de enviar. Repetirla devuelve lo mismo.
CREATE OR REPLACE FUNCTION public.confirm_media_export(p_account uuid, p_export uuid)
RETURNS bigint
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_count bigint;
BEGIN
  UPDATE public.media_exports SET confirmed_at = coalesce(confirmed_at, now())
    WHERE id = p_export AND account_id = p_account AND delivered_at IS NOT NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE public.inbound_media SET exported_at = coalesce(exported_at, now())
    WHERE export_id = p_export AND account_id = p_account AND status = 'stored';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.media_export_summary(p_account uuid)
RETURNS TABLE (exportable_files bigint, exportable_bytes bigint, exported_files bigint, exported_bytes bigint)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT count(*) FILTER (WHERE i.exported_at IS NULL),
    coalesce(sum(i.bytes) FILTER (WHERE i.exported_at IS NULL), 0)::bigint,
    count(*) FILTER (WHERE i.exported_at IS NOT NULL),
    coalesce(sum(i.bytes) FILTER (WHERE i.exported_at IS NOT NULL), 0)::bigint
  FROM public.inbound_media i
  WHERE i.account_id = p_account AND i.status = 'stored';
$$;

REVOKE ALL ON FUNCTION public.open_media_export(uuid, uuid, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.confirm_media_export(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.media_export_summary(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.open_media_export(uuid, uuid, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.confirm_media_export(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.media_export_summary(uuid) TO service_role;

INSERT INTO public.schema_release (version, bundle)
VALUES ('114', 'supabase/migrations/114_media_exports.sql')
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
  ('114', 'docs/deploy/media-exports.sql')
ON CONFLICT (version) DO NOTHING;
