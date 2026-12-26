-- ============================================================
-- CRM — acceso de exadministradores
-- Migration 112.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/former-admin-access.sql 112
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
-- ##  112_former_admin_access.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 112_former_admin_access
--
-- Las claves API y los webhooks valen mientras quien los creó administre la
-- empresa. El secreto de un webhook solo lo lee el servidor.
--
-- Va ANTES del despliegue: el código anterior funciona con ella. No cambia
-- claves ni webhooks de quien salió antes. Idempotente. En una transacción.
-- Origen: upstream 073_former_admin_access y 074_hide_stored_secrets.
-- ============================================================

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.stop_former_admin_access()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.api_keys SET revoked_at = now()
    WHERE account_id = OLD.account_id AND created_by = OLD.user_id AND revoked_at IS NULL;
  UPDATE public.webhook_endpoints SET is_active = false
    WHERE account_id = OLD.account_id AND created_by = OLD.user_id AND is_active;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.stop_former_admin_access() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER stop_former_admin_access
  AFTER UPDATE OF account_id, account_role ON public.profiles
  FOR EACH ROW
  WHEN (
    OLD.account_id IS DISTINCT FROM NEW.account_id
    OR (OLD.account_role IN ('owner', 'admin') AND NEW.account_role NOT IN ('owner', 'admin'))
  )
  EXECUTE FUNCTION public.stop_former_admin_access();

-- Al borrar un usuario de Auth, la clave foránea deja `created_by` en nulo.
CREATE OR REPLACE FUNCTION public.stop_api_key_without_author()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.revoked_at := coalesce(NEW.revoked_at, now());
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.stop_api_key_without_author() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER stop_api_key_without_author
  BEFORE UPDATE OF created_by ON public.api_keys
  FOR EACH ROW WHEN (OLD.created_by IS NOT NULL AND NEW.created_by IS NULL)
  EXECUTE FUNCTION public.stop_api_key_without_author();

CREATE OR REPLACE FUNCTION public.stop_webhook_without_author()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.is_active := false;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.stop_webhook_without_author() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER stop_webhook_without_author
  BEFORE UPDATE OF created_by ON public.webhook_endpoints
  FOR EACH ROW WHEN (OLD.created_by IS NOT NULL AND NEW.created_by IS NULL)
  EXECUTE FUNCTION public.stop_webhook_without_author();

-- Ninguna pantalla usa esta tabla: la escribe solo el servidor.
REVOKE ALL ON public.webhook_endpoints FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, account_id, created_by, url, events, is_active, last_delivery_at,
  failure_count, created_at, failing_since, warned_at
) ON public.webhook_endpoints TO authenticated;

INSERT INTO public.schema_release (version, bundle)
VALUES ('112', 'supabase/migrations/112_former_admin_access.sql')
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
  ('112', 'docs/deploy/former-admin-access.sql')
ON CONFLICT (version) DO NOTHING;
