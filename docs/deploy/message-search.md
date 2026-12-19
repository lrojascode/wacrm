# Búsqueda en mensajes (092): cómo aplicarla en una base con datos

La migración `092_message_search.sql` crea un índice sobre `messages`. Crear un índice de la forma
normal impide escribir en la tabla mientras dura: no entrarían mensajes. Por eso, en una base con
datos, el índice se crea antes, aparte y con `CONCURRENTLY`. En una base vacía (instalación nueva,
local, CI) basta con la migración o con `full-install.sql`.

Hazlo en este orden. Todo es repetible.

## 1. Cuánto hay

En el editor SQL:

```sql
SELECT reltuples::bigint AS mensajes, pg_size_pretty(pg_table_size('public.messages')) AS tabla
FROM pg_class WHERE oid = 'public.messages'::regclass;

SELECT pid, now() - xact_start AS abierta_desde, state
FROM pg_stat_activity
WHERE xact_start < now() - interval '5 minutes' AND pid <> pg_backend_pid();
```

Revisa las transacciones largas antes de iniciar el índice. La creación concurrente puede esperar a que terminen.

## 2. Extensión y función de texto

En el editor SQL, pega y ejecuta:

```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

CREATE OR REPLACE FUNCTION public.message_search_text(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT pg_catalog.translate(
    pg_catalog.lower(normalize(p_text, NFC)),
    'áàâäãåéèêëíìîïóòôöõúùûüñçýÿ',
    'aaaaaaeeeeiiiiooooouuuuncyy');
$$;
GRANT EXECUTE ON FUNCTION public.message_search_text(text) TO PUBLIC;

SELECT format(
  'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_search_trgm ON public.messages USING gin (public.message_search_text(content_text) %I.gin_trgm_ops);',
  n.nspname) AS sentencia
FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
WHERE e.extname = 'pg_trgm';
```

Es el mismo texto que trae la migración. La última consulta devuelve la sentencia del paso 3 ya
escrita (normalmente con `extensions.gin_trgm_ops`). Cópiala.

## 3. El índice, sola y fuera de transacción

Con `psql` (o cualquier cliente) por la **conexión directa** o por el **pooler en modo sesión
(puerto 5432)**, nunca por el puerto 6543. La cadena está en Supabase → Project Settings →
Database → Connection string.

```sql
SET statement_timeout = 0;
-- pega aquí, sola, la sentencia que devolvió el paso 2:
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_search_trgm ON public.messages USING gin (public.message_search_text(content_text) extensions.gin_trgm_ops);
```

Mientras corre, la aplicación sigue recibiendo y enviando mensajes.

## 4. Comprobar que quedó válido

```sql
SELECT c.relname, i.indisvalid, i.indisready, pg_size_pretty(pg_relation_size(c.oid)) AS ocupa
FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
WHERE c.relname = 'idx_messages_search_trgm';
```

Debe devolver una fila con `indisvalid = true` e `indisready = true`.

Si `indisvalid` es `false` (se cortó la conexión, saltó un tope de tiempo): el índice a medias no
se usa pero sí frena las escrituras. Bórralo y repite el paso 3:

```sql
DROP INDEX CONCURRENTLY IF EXISTS public.idx_messages_search_trgm;
```

(también sola y fuera de transacción).

## 5. La migración

En el editor SQL, pega `docs/deploy/message-search.sql` entero. Encuentra el índice hecho, crea la
función de búsqueda, actualiza las estadísticas y registra la 092. Si se detiene con «índices a
medias» o «falta idx_messages_search_trgm», vuelve al paso 4.

## 6. Verificar

`docs/deploy/check-applied.sql`: la fila `092 message search` debe decir `APPLIED` y `registrado`.

Después, y solo después, se une el PR que trae el archivo de la migración.

## Volver atrás

Nada de esto cambia el comportamiento de la aplicación que ya corre. Si el índice diera algún
problema, se puede quitar en cualquier momento (sola y fuera de transacción); la búsqueda seguiría
funcionando, más lenta:

```sql
DROP INDEX CONCURRENTLY IF EXISTS public.idx_messages_search_trgm;
```

No borres la fila de `schema_release` mientras el archivo de la migración siga en `main`:
`/api/health` daría 503.
