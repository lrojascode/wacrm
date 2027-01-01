-- ============================================================
-- CRM — private media buckets
-- Migration 116.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/private-media-buckets.sql 116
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
-- ##  116_private_media_buckets.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 116_private_media_buckets
--
-- `chat-media` y `flow-media` dejan de tener enlaces públicos: la aplicación
-- los sirve por /api/media y firma los que entrega a Meta.
--
-- Origen: upstream 069_private_storage_buckets, sin reescribir datos.
-- Se aplica DESPUES de desplegar el código que firma y traduce.
-- Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

UPDATE storage.buckets SET public = false
  WHERE id IN ('chat-media', 'flow-media') AND public;

INSERT INTO public.schema_release (version, bundle)
VALUES ('116', 'supabase/migrations/116_private_media_buckets.sql')
ON CONFLICT (version) DO NOTHING;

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
  ('116', 'docs/deploy/private-media-buckets.sql')
ON CONFLICT (version) DO NOTHING;
