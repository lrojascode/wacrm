-- ============================================================
-- 115_media_space
--
-- Qué hacer cuando se llena el espacio de los archivos recibidos.
--
--   1. `accounts.media_when_full`: lo que eligió cada empresa.
--   2. `releasing` y `released`: retirado de la nube. `releasing` sigue
--      ocupando hasta que el objeto se borra de verdad.
--   3. Al reservar sin hueco, se retira lo que la empresa permite.
--
-- Se aplica ANTES de desplegar. El código anterior trata 'wait' como un
-- error y reintenta. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS media_when_full text NOT NULL DEFAULT 'release_exported'
    CHECK (media_when_full IN ('stop', 'release_exported', 'release_oldest'));
COMMENT ON COLUMN public.accounts.media_when_full IS
  'Al llenarse: no guardar más, retirar lo ya descargado o retirar lo más antiguo. Lo cambia el servidor.';

ALTER TABLE public.inbound_media ADD COLUMN IF NOT EXISTS released_at timestamptz;
ALTER TABLE public.inbound_media DROP CONSTRAINT IF EXISTS inbound_media_status_check;
ALTER TABLE public.inbound_media ADD CONSTRAINT inbound_media_status_check
  CHECK (status IN ('pending', 'stored', 'too_large', 'expired', 'full', 'releasing', 'released'));

DROP INDEX IF EXISTS public.idx_inbound_media_space;
CREATE INDEX IF NOT EXISTS idx_inbound_media_occupied
  ON public.inbound_media (account_id) INCLUDE (bytes)
  WHERE status IN ('pending', 'stored', 'releasing');

-- Retira los más antiguos hasta sumar `p_bytes`; NULL: todos los que se pueda.
CREATE OR REPLACE FUNCTION public.free_inbound_media(p_account uuid, p_bytes bigint, p_only_exported boolean)
RETURNS TABLE (files bigint, bytes bigint)
LANGUAGE sql
SET search_path = ''
AS $$
  WITH candidates AS (
    SELECT i.message_id,
      sum(i.bytes) OVER (ORDER BY m.created_at, i.message_id ROWS UNBOUNDED PRECEDING) - i.bytes AS before
    FROM public.inbound_media i
    JOIN public.messages m ON m.id = i.message_id
    WHERE i.account_id = p_account AND i.status = 'stored'
      AND (NOT p_only_exported OR i.exported_at IS NOT NULL)
  ), moved AS (
    UPDATE public.inbound_media i SET status = 'releasing'
    FROM candidates c
    WHERE c.message_id = i.message_id AND i.account_id = p_account AND i.status = 'stored' AND (p_bytes IS NULL OR c.before < p_bytes)
    RETURNING i.message_id, i.bytes
  ), jobs AS (
    INSERT INTO public.background_jobs (account_id, kind, payload)
    SELECT p_account, 'media.free', jsonb_build_object('message', moved.message_id) FROM moved
  )
  SELECT count(*), coalesce(sum(moved.bytes), 0)::bigint FROM moved;
$$;

-- Como en la anterior, y además 'wait': se está haciendo hueco; reintentar.
CREATE OR REPLACE FUNCTION public.reserve_inbound_media(
  p_account uuid, p_message uuid, p_bytes bigint, p_total bigint
) RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_total bigint;
  v_account bigint;
  v_releasing bigint;
  v_limit bigint;
  v_mode text;
  v_short bigint;
  v_available bigint;
BEGIN
  IF p_bytes IS NULL OR p_bytes <= 0 OR p_total IS NULL OR p_total <= 0 THEN
    RAISE EXCEPTION 'invalid size' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('inbound_media_space', 0));

  IF NOT EXISTS (
    SELECT 1 FROM public.inbound_media
    WHERE message_id = p_message AND account_id = p_account AND status = 'pending'
  ) THEN RETURN 'gone'; END IF;

  SELECT coalesce(sum(i.bytes), 0), coalesce(sum(i.bytes) FILTER (WHERE i.account_id = p_account), 0),
      coalesce(sum(i.bytes) FILTER (WHERE i.account_id = p_account AND i.status = 'releasing'), 0)
    INTO v_total, v_account, v_releasing
    FROM public.inbound_media i
    WHERE i.status IN ('pending', 'stored', 'releasing') AND i.message_id <> p_message;
  SELECT a.media_limit_bytes, a.media_when_full INTO v_limit, v_mode
    FROM public.accounts a WHERE a.id = p_account;

  v_short := greatest(v_total + p_bytes - p_total, v_account + p_bytes - coalesce(v_limit, p_total));
  IF v_short <= 0 THEN
    UPDATE public.inbound_media SET bytes = p_bytes
      WHERE message_id = p_message AND account_id = p_account AND status = 'pending';
    RETURN 'ok';
  END IF;
  IF v_releasing >= v_short THEN RETURN 'wait'; END IF;

  -- Si ni retirándolo todo cabría, no se retira nada.
  SELECT coalesce(sum(i.bytes), 0) INTO v_available
    FROM public.inbound_media i
    WHERE i.account_id = p_account AND i.status = 'stored'
      AND (v_mode = 'release_oldest' OR (v_mode = 'release_exported' AND i.exported_at IS NOT NULL));
  IF v_available + v_releasing < v_short THEN
    UPDATE public.inbound_media SET status = 'full', bytes = NULL
      WHERE message_id = p_message AND account_id = p_account AND status = 'pending';
    RETURN 'full';
  END IF;

  -- Un 5 % de más, para no retirar archivos con cada uno que llega.
  PERFORM public.free_inbound_media(
    p_account,
    v_short - v_releasing + coalesce(v_limit, p_total) / 20,
    v_mode = 'release_exported'
  );
  RETURN 'wait';
END;
$$;

-- Diaria: repite los borrados que se quedaron a medias y, si vuelve a haber
-- hueco, los archivos que no cupieron y Meta todavía conserva.
CREATE OR REPLACE FUNCTION public.retry_inbound_media(p_total bigint)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_count integer;
  v_more integer := 0;
BEGIN
  INSERT INTO public.background_jobs (account_id, kind, payload)
    SELECT i.account_id, 'media.free', jsonb_build_object('message', i.message_id)
    FROM public.inbound_media i
    WHERE i.status = 'releasing' AND NOT EXISTS (
      SELECT 1 FROM public.background_jobs j
      WHERE j.account_id = i.account_id AND j.kind = 'media.free'
        AND j.status IN ('pending', 'running') AND j.payload->>'message' = i.message_id::text
    );
  GET DIAGNOSTICS v_count = ROW_COUNT;

  WITH space AS (
    SELECT a.id, coalesce(a.media_limit_bytes, p_total) AS account_limit,
      coalesce(sum(i.bytes), 0) AS used, sum(coalesce(sum(i.bytes), 0)) OVER () AS total
    FROM public.accounts a
    LEFT JOIN public.inbound_media i
      ON i.account_id = a.id AND i.status IN ('pending', 'stored', 'releasing')
    WHERE a.save_inbound_media
    GROUP BY a.id
  ), again AS (
    UPDATE public.inbound_media i SET status = 'pending'
    FROM space s, public.messages m
    WHERE i.account_id = s.id AND m.id = i.message_id AND i.status = 'full'
      AND m.created_at > now() - interval '7 days'
      AND s.used < s.account_limit * 0.9 AND s.total < p_total * 0.9
    RETURNING i.account_id, i.message_id
  )
  -- Sin `dedupe_key`: el trabajo original sigue en la tabla, ya terminado.
  INSERT INTO public.background_jobs (account_id, kind, payload)
    SELECT account_id, 'media.save', jsonb_build_object('message', message_id) FROM again;
  GET DIAGNOSTICS v_more = ROW_COUNT;
  RETURN v_count + v_more;
END;
$$;

-- `releasing` ocupa.
CREATE OR REPLACE FUNCTION public.inbound_media_usage(p_account uuid)
RETURNS TABLE (files bigint, bytes bigint, others_bytes bigint, not_saved bigint)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT count(*) FILTER (WHERE i.account_id = p_account AND i.status = 'stored'),
    coalesce(sum(i.bytes) FILTER (WHERE i.account_id = p_account AND i.status IN ('pending', 'stored', 'releasing')), 0)::bigint,
    coalesce(sum(i.bytes) FILTER (WHERE i.account_id <> p_account AND i.status IN ('pending', 'stored', 'releasing')), 0)::bigint,
    count(*) FILTER (WHERE i.account_id = p_account AND i.status = 'full' AND i.created_at > now() - interval '30 days')
  FROM public.inbound_media i;
$$;

REVOKE ALL ON FUNCTION public.free_inbound_media(uuid, bigint, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_inbound_media(uuid, uuid, bigint, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.retry_inbound_media(bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inbound_media_usage(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.free_inbound_media(uuid, bigint, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_inbound_media(uuid, uuid, bigint, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.retry_inbound_media(bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.inbound_media_usage(uuid) TO service_role;

INSERT INTO public.schema_release (version, bundle)
VALUES ('115', 'supabase/migrations/115_media_space.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
