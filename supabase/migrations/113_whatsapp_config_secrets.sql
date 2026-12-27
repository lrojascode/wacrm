-- ============================================================
-- 113_whatsapp_config_secrets
--
-- Las credenciales de WhatsApp las lee solo el servidor. El propietario sigue
-- viendo el resto de la conexión.
--
-- CUÁNDO: DESPUÉS de desplegar la versión que las lee desde el servidor. Una
-- pestaña abierta con la versión anterior no carga los ajustes de WhatsApp
-- hasta recargar. Idempotente. En una transacción.
--
-- Vuelta atrás, en caliente:
--   GRANT SELECT ON public.whatsapp_config TO authenticated;
-- Origen: upstream 074_hide_stored_secrets.
-- ============================================================

SET LOCAL lock_timeout = '3s';

REVOKE SELECT ON public.whatsapp_config FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, account_id, user_id, phone_number_id, waba_id, status, connected_at,
  created_at, updated_at, registered_at, subscribed_apps_at, last_registration_error
) ON public.whatsapp_config TO authenticated;

INSERT INTO public.schema_release (version, bundle)
VALUES ('113', 'supabase/migrations/113_whatsapp_config_secrets.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
