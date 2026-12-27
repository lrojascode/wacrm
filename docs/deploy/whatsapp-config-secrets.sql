-- ============================================================
-- CRM — credenciales de WhatsApp solo en el servidor
-- Migration 113.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/whatsapp-config-secrets.sql 113
--
-- COMO SE APLICA: DESPUES de desplegar, al reves que los demas
--   1. Primero se une el PR y se despliega el codigo nuevo. Ese codigo no
--      necesita esta migracion: /api/health no falla mientras falte
--      (AFTER_DEPLOY en src/lib/observability/schema.ts).
--   2. Cuando el codigo nuevo lleve en produccion el tiempo que pida su
--      guia (docs/deploy/README.md), en una ventana tranquila:
--      Supabase Cloud -> SQL Editor -> New query, pegar este archivo
--      entero y ejecutarlo.
--   3. Ejecutar docs/deploy/check-applied.sql: su fila debe salir APPLIED.
--
-- Aplicarlo antes de desplegar puede bloquear acciones de la version
-- anterior de la aplicacion, que todavia no sigue la regla nueva.
--
-- Reejecutable: no duplica nada ni reescribe el registro.
--
-- SI EL EDITOR DA UN ERROR DE SINTAXIS SIN SENTIDO
--   Es su separador de sentencias, no el SQL. Ejecuta el archivo por
--   tramos: cada banner `-- ####` empieza una migracion.
-- ============================================================


-- ############################################################
-- ##  113_whatsapp_config_secrets.sql
-- ############################################################

BEGIN;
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
  ('113', 'docs/deploy/whatsapp-config-secrets.sql')
ON CONFLICT (version) DO NOTHING;
