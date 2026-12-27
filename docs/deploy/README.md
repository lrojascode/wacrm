# Bundles de despliegue

Este proyecto no tiene un ejecutor de migraciones en producción: el SQL se
pega a mano en el editor de Supabase Cloud. Los archivos de esta carpeta son
los que se pegan, y **todos se generan** desde `supabase/migrations/` con
`scripts/deploy/bundle-migrations.sh` — nunca se editan a mano, o dejan de
coincidir con lo que corre en local.

## Desplegar en Coolify

Si lo que buscas es *"¿qué SQL corro y en qué orden para hacer un deploy?"*,
está en **[coolify.md](coolify.md)**: el orden de los bundles, las dos
comprobaciones que el catálogo no puede hacer por ti, y los cambios de
comportamiento que conviene avisar antes de desplegar.

## WACRM Next (059 a 069)

La entrega más reciente, y la única que **no** es solo aditiva: rompe la
aplicación anterior si se aplica sin su puente. El orden, los ensayos y la
vuelta atrás están en **[wacrm-next.md](wacrm-next.md)**.

## Inbox: lectura compartida (054)

El bundle incremental es `inbox-read-state.sql`. Preserva los contadores
históricos válidos y añade reconocimientos por mensaje. No usar un reset ni
poner los contadores en cero. El preflight, compatibilidad y verificaciones
están en [inbox-unread-and-mobile.md](../testing/inbox-unread-and-mobile.md).

## Adjuntos y resúmenes de IA

En una base existente, aplicar `ai-attachments-summaries.sql` antes de
actualizar la aplicación. El bundle añade los ajustes de IA por cuenta,
las notas protegidas y los trabajos de resumen. Cada cuenta puede activar
los resúmenes diarios y al cierre de forma independiente. Usar Node 24
para construir y probar esta entrega, igual que en CI.

## Cuál usar

| Situación | Archivo |
|---|---|
| **Desplegar en un servicio nuevo, desde cero** | `full-install.sql` |
| Actualizar una base que ya está en producción | el bundle de la release correspondiente |
| Saber qué falta aplicar en una base | `check-applied.sql` |

### `full-install.sql` — instalación nueva

Contiene las migraciones 001 a 116 en orden, en un solo archivo. Es lo
que hay que correr cuando se levanta el CRM en una cuenta de Supabase nueva:
otro cliente, otro entorno, una migración de proveedor.

Se corre **una vez**, antes de desplegar el código de la aplicación.

Después, `check-applied.sql` debe reportar todas las filas como `APPLIED`.

## Primeras entregas (090 a 094)

Para actualizar una instalación existente, aplica los bundles antes de desplegar el código, en este orden:

1. `quick-reply-shortcuts.sql` (090).
2. `scheduled-messages.sql` (091).
3. Sigue [el procedimiento de búsqueda en mensajes](message-search.md) para crear el índice concurrentemente y aplicar `message-search.sql` (092).
4. `business-hours.sql` (093).
5. `deal-closing.sql` (094).

Ejecuta `check-applied.sql` y confirma que las cinco migraciones figuran como aplicadas y registradas antes de fusionar el PR.

## Adjuntos de respuestas rápidas (095)

Aplica `quick-reply-attachments.sql` (095) antes de desplegar el código. La aplicación anterior sigue
funcionando con ella: no escribe las columnas nuevas y su llamada a `create_quick_reply` sigue siendo
válida. Después, `check-applied.sql` debe mostrar la 095 como `APPLIED`.

## Protección del cierre de negocios (096): después de desplegar

`deal-closing-strict.sql` (096) es de las que se aplican **después** de desplegar el código, como la
072, la 074 y la 082: la aplicación anterior cierra negocios desde el navegador y esta migración se lo
impide. El orden es el contrario al de las demás:

1. Se une el PR y se despliega. El código no necesita la migración, y `/api/health` solo la avisa como
   pendiente (no retiene el despliegue).
2. Los cierres por el servidor (partes 4 y 5) llevan desplegados al menos un día y el equipo ha recargado
   la aplicación. Si una instalación anterior sigue usando esta misma base (el puente de compatibilidad
   de [wacrm-next.md](wacrm-next.md) sigue abierto), allí dejará de poder cerrarse un negocio: aplica la
   096 cuando esa instalación esté apagada, o después de avisar a quienes la usan.
3. En una ventana tranquila, pega `deal-closing-strict.sql` en el editor SQL.
4. `check-applied.sql` debe mostrar «096 deal closing strict» como `APPLIED` y registrada.
5. Prueba inmediata: marcar Ganado y Deshacer en un chat de prueba.

Vuelta atrás (una línea, en caliente; la función puede quedarse):

```sql
DROP TRIGGER IF EXISTS guard_deal_writes ON public.deals;
DELETE FROM public.schema_release WHERE version = '096';
```

## Ventas a anuncios (097)

Aplica `ad-conversions.sql` (097) antes de desplegar el código. Solo añade: dos tablas nuevas
(`meta_conversion_settings` y `conversion_events`), el aviso `conversion_failed` y ocho funciones, todo
apagado mientras no haya ajustes guardados. Necesita la 094; es independiente de la 096. Después, `check-applied.sql` debe mostrar
la 097 como `APPLIED`, y `SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname =
'notifications_type_check';` debe contener `conversion_failed` y `scheduled_message_failed`.

## Archivos recibidos (111)

Los archivos que manda un cliente se copian a un bucket S3 privado, porque Meta los conserva pocos días.
Aplica `inbound-media.sql` (111) antes de desplegar el código. La aplicación anterior sigue igual y los
trabajos esperan al código nuevo; mientras tanto puede salir la alerta `queue_stuck:jobs`, que se cierra sola.

1. Mide lo que vendrá:

   ```sql
   SELECT c.account_id, m.content_type, count(*) AS archivos_30_dias
   FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
   WHERE m.sender_type = 'customer' AND m.created_at > now() - interval '30 days'
     AND m.media_url LIKE '/api/whatsapp/media/%'
   GROUP BY 1, 2 ORDER BY 3 DESC;
   ```

2. Si los respaldos comparten la cuenta de Cloudflare, mide lo que ocupan (`rclone size`) y pon
   `MEDIA_LIMIT_GB` en 9 menos esos GB, y como mucho 5.
3. En Cloudflare → R2, crea un bucket **sin acceso público ni dominio** y un token «Object Read & Write»
   limitado **solo a ese bucket**, distinto del de respaldos. Guarda las variables `MEDIA_S3_*`
   (`.env.local.example`) solo en ejecución. No le pongas regla de ciclo de vida.
4. La web de pruebas usa **otro bucket y otro token**, o se apaga allí:
   `UPDATE public.accounts SET save_inbound_media = false;`.
5. Pega el bundle, despliega y fija la parte de cada empresa que ya existía:
   `UPDATE public.accounts SET media_limit_bytes = <bytes> WHERE id = '<empresa>';`
6. Con el código en marcha, rescata lo que Meta aún conserva: `SELECT public.queue_recent_inbound_media();`.
   Repítelo si devuelve 5000.
7. Al día siguiente: `SELECT status, count(*), pg_size_pretty(sum(bytes)) FROM public.inbound_media GROUP BY 1;`.

**Revertir:** vuelve al código anterior; los archivos se piden otra vez a Meta. Para dejar de apuntar:
`DROP TRIGGER message_inbound_media ON public.messages;`. No borres la tabla ni el bucket: contienen
archivos que Meta ya no tiene.

## Descarga de los archivos recibidos (114)

El propietario descarga esos archivos por partes desde Ajustes → Exportar datos. Aplica
`media-exports.sql` (114) antes de desplegar el código; necesita la 111. La aplicación anterior sigue
igual. No hay variables nuevas: sin las `MEDIA_S3_*` no se ofrece la descarga.

Tras desplegar, en la web de pruebas, descarga una parte de 500 MB a través del proxy y ábrela en
Windows y en macOS. Si el proxy la corta por tiempo, baja `PART_BYTES` en
`src/app/api/export/media/route.ts`. La copia automática a un disco o NAS está en
[`docs/operations/archivos-recibidos.md`](../operations/archivos-recibidos.md).

**Revertir:** vuelve al código anterior; la tabla no estorba.

## Qué pasa al llenarse el espacio (115)

Cada propietario elige en Ajustes → Exportar datos: dejar de guardar, borrar lo ya descargado (por
defecto) o borrar siempre lo más antiguo. Aplica `media-space.sql` (115) antes de desplegar el código;
necesita la 114. La aplicación anterior sigue funcionando: ante la respuesta nueva al reservar espacio,
reintenta. Desde que se aplica, lo ya confirmado como descargado puede retirarse al llenarse; los borrados
esperan al código nuevo. No hay variables nuevas.

Tras desplegar, en la web de pruebas, con `MEDIA_LIMIT_GB=0.05`: llena el espacio, descarga, confirma,
recibe otro archivo y comprueba que entra y que el chat dice que el anterior se retiró.

**Revertir:** vuelve al código anterior y, para dejar de retirar,
`UPDATE public.accounts SET media_when_full = 'stop';`. Lo retirado solo está en los ZIP.

## Archivos del chat privados (116): después de desplegar

`private-media-buckets.sql` (116) quita los enlaces públicos de `chat-media` y `flow-media`; `avatars` y
`brand-assets` siguen públicos. La aplicación sirve esos archivos con sesión y firma los que entrega a
Meta, así que va **después** del código, y `/api/health` solo la avisa como pendiente.

Antes de aplicarla:

- El código que firma los enlaces y el que sirve los archivos con sesión llevan en producción **al menos
  7 días**, sin errores `Media file not found` en los envíos. El equipo ha recargado la aplicación: una
  pestaña anterior dejaría de mostrar los archivos enviados.
- Si alguna integración externa abre el `media_url` de la API pública, ya usa su clave de API
  ([`docs/public-api.md`](../public-api.md)).

1. Busca enlaces públicos escritos **dentro de textos** que se envían a clientes. No se traducen y
   dejarían de abrirse:

   ```sql
   WITH textos AS (
     SELECT account_id, 'respuesta rápida' AS origen, id::text AS id,
       concat(content_text, interactive_payload::text) AS texto FROM public.quick_replies
     UNION ALL
     SELECT account_id, 'plantilla', id::text,
       concat(body_text, buttons::text) FROM public.message_templates
     UNION ALL
     SELECT a.account_id, 'automatización', s.id::text, s.step_config::text
       FROM public.automation_steps s JOIN public.automations a ON a.id = s.automation_id
     UNION ALL
     SELECT f.account_id, 'flujo', n.id::text, (n.config - 'media_url')::text
       FROM public.flow_nodes n JOIN public.flows f ON f.id = n.flow_id
     UNION ALL
     SELECT account_id, 'mensaje programado', id::text, content_text
       FROM public.scheduled_messages WHERE status = 'pending'
     UNION ALL
     SELECT account_id, 'aviso fuera de horario', account_id::text, away_message
       FROM public.business_hours
   )
   SELECT account_id, origen, id FROM textos
   WHERE texto ~ '/object/public/(chat|flow)-media/';
   ```

   Si hay filas, no sigas: cambia cada enlace por un archivo adjunto o por una dirección propia de la
   empresa.
2. Pega `private-media-buckets.sql` en el editor SQL, en una hora tranquila. `check-applied.sql` debe
   mostrar «116 private media buckets» como `APPLIED` y registrada.
3. Prueba enseguida: abrir una foto antigua enviada, enviar una imagen, una cotización y una plantilla con
   cabecera.
4. Abre sin sesión la URL pública de un archivo de prueba **nuevo**: no debe responder. Uno abierto antes
   puede seguir en la caché de Storage alrededor de una hora.

**Revertir, en caliente** (hazlo **antes** de volver a un código que no firme los enlaces):

```sql
UPDATE storage.buckets SET public = true WHERE id IN ('chat-media', 'flow-media');
DELETE FROM public.schema_release WHERE version = '116';
```

No vuelvas a ejecutar después las migraciones 016 ni 023 por separado: hacen públicos sus buckets.

### El registro de aplicación

Desde la migración 053 **cada bundle deja constancia de haberse
aplicado** en la tabla `schema_release`, una fila por migración. Ya no
hay que deducir del esquema qué le falta a un proyecto: se pregunta.

`check-applied.sql` muestra las dos cosas juntas, y lo interesante es
cuándo **no** coinciden:

| `status` | `registro` | Qué significa |
|---|---|---|
| APPLIED | registrado | Todo en orden. |
| APPLIED | sin registrar | El objeto está pero nadie anotó el bundle. Normal en proyectos anteriores a la 053 — el relleno retroactivo solo registra lo que puede comprobar. En uno reciente, significa que el editor cortó el script antes del final. |
| MISSING | registrado | **El caso que este cruce existe para cazar.** Alguien lo dio por aplicado y no lo está: un script cortado a la mitad deja exactamente esto. |

El bloque de registro va al **final** de cada bundle a propósito. Si el
editor de Supabase corta el script —pasa, y por eso más abajo se
explica cómo correrlo por tramos— la fila no se escribe, y la
discrepancia salta. Registrar al principio habría dado por bueno un
bundle a medio aplicar.

Reaplicar un bundle no duplica filas ni reescribe la fecha
(`ON CONFLICT DO NOTHING`): la primera aplicación es el dato con valor
forense, la repetición no.

> **No es reejecutable.** Se detiene al empezar si el CRM ya está instalado:
> la 054 confirma su propia transacción, así que repetirlo dejaría funciones y
> políticas viejas encima de las nuevas. También confirma tras la 060, porque
> Postgres no deja usar un valor de enum en la misma transacción que lo crea;
> los avisos sobre `COMMIT` son normales. Si falla a medias, empezar otra vez
> en un proyecto vacío.
>
> **Pesa ~420 KB.** Si el editor de Supabase se atraganta o reporta un error
> de sintaxis que no tiene sentido, no es el SQL: es su separador de
> sentencias del lado del cliente. Cada migración empieza con un banner
> `-- ####` y son independientes en ese orden, así que se puede correr por
> tramos copiando de banner a banner.

### Números de migración

- Un número, un archivo. Antes de elegir el siguiente, mirar
  `supabase/migrations/` en `main`.
- **Un parche del proyecto original no conserva su número.** Las dos historias
  usan los mismos desde la 037, y `schema_release` no sabría distinguirlos: lo
  daría por aplicado. Se renumera con el siguiente libre y su cabecera cita el
  original, por ejemplo `-- Origen: upstream 055_authz_membership_holes`.
- Toda migración termina registrándose en `schema_release`. La aplicación
  compara ese registro con sus propios archivos: si falta una, `/api/health`
  responde 503 y una instalación con esa comprobación activa conserva la versión
  anterior ([arranque y salud](../operations/arranque-y-salud.md)).
- Si una migración se aplica **después** de desplegar, añadir su número a
  `AFTER_DEPLOY` en `src/lib/observability/schema.ts`.

### Bundles por release — base existente

`owner-only-settings.sql`, `brand-display.sql`, `contact-tasks.sql`,
`calls.sql`, `account-appearance.sql`, `ads-attribution.sql`,
`revoke-public-execute.sql`, `schema-release.sql`, etc. Cada uno cubre una
entrega concreta, y todos registran su paso en `schema_release`.

> **`revoke-public-execute.sql` (052) no es una mejora, es un parche de
> seguridad.** Hasta aplicarlo, once funciones `SECURITY DEFINER` —que se
> saltan RLS por definición— son invocables con la clave `anon`, la que va
> dentro del bundle del navegador. Comprobado: un solo POST anónimo a
> `rpc/record_webhook_failure` desactivaba el webhook de cualquier
> inquilino. Aplícalo en **todos** los proyectos de cliente antes que
> cualquier otra cosa pendiente, y confirma con `check-applied.sql`.

Se mantienen uno por release a propósito: al pegarlos a mano, *"¿cuál me
falta correr?"* es exactamente la pregunta que un archivo fusionado vuelve
imposible de responder. `full-install.sql` no los reemplaza — resuelve un
problema distinto (empezar de cero, donde no hay historial que consultar).

**No corras `full-install.sql` sobre una base en producción** para "ponerla al
día". Reejecuta todas las migraciones cuando lo que necesitas son las que
faltan, y se detiene con error si el CRM ya está instalado. Usa `check-applied.sql` para saber cuáles
son y corre solo esos bundles.

## Regenerar

Tras añadir una migración nueva, hay cuatro cosas que hacer:

```bash
# 1. El bundle de la release nueva
TITLE="mi release" ./scripts/deploy/bundle-migrations.sh docs/deploy/mi-release.sql 054

# 2. Los de WACRM Next y el de instalación completa (toma todas las
#    migraciones de la carpeta)
./scripts/deploy/build-wacrm-next.sh

# 3. Ensayarlos en bases desechables
./scripts/deploy/prove-wacrm-next.sh
```

4. Añadir la fila correspondiente en `check-applied.sql`, detectando algo que
   solo esa migración cree.

> El script recibe los números como argumentos separados. En zsh, pasar una
> variable con saltos de línea **no** los separa: se manda como un solo
> argumento y el bundle sale vacío salvo la cabecera. Escríbelos en línea.

## Verificar un bundle antes de confiar en él

Lo que se hizo con `full-install.sql`, y conviene repetir si se regenera:

```bash
# 1. Aplica desde cero como script único, sin errores
psql "$DB_URL" -v ON_ERROR_STOP=1 -f docs/deploy/full-install.sql

# 2. Y produce el mismo esquema que las migraciones una a una
pnpm db:reset
```

`pnpm db:reset` y no `supabase db reset`: la CLI aplica cada migración sin transacción, y desde la
070 se escriben para el SQL Editor, que sí la abre. El script las envuelve mientras corre la CLI
(`docs/testing/ci-y-ruleset.md`).

Comparando tablas, columnas, políticas, funciones, índices y restricciones,
ambos caminos deben dar exactamente el mismo resultado.

## Nota sobre `supabase db reset` y la migración 047

Tras un `db reset` local, `check-applied.sql` reporta `047 owner-only
settings` como MISSING aunque la migración corrió. No es un fallo: el CLI de
Supabase reaplica su propio `GRANT ALL ON ALL TABLES` **después** de las
migraciones, y eso vuelve a abrir los permisos por columna que la 047
restringe. Solo pasa en local; producción aplica el bundle una vez y no corre
nada después. Para restaurarlo sin resetear:

```sql
REVOKE UPDATE ON accounts FROM authenticated;
GRANT UPDATE (name, default_currency) ON accounts TO authenticated;
```
