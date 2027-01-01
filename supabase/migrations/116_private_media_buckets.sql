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
