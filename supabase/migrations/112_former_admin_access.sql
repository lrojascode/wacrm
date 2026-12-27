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
