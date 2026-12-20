# Ventas a Meta

Guía de operación del envío de ventas ganadas a Meta (anuncios de clic a WhatsApp). Para quien despliega, activa y diagnostica; el propietario de la empresa tiene su propia ayuda en Ajustes → Ventas a anuncios.

## 1. Qué es y qué viaja a Meta

Cuando un negocio se marca como ganado y el contacto llegó por un anuncio de clic a WhatsApp, el CRM avisa a Meta de esa venta, para que los anuncios busquen compradores y no solo conversaciones. Está apagado hasta que el propietario lo enciende; mientras no lo hace, no sale ninguna petición a Meta.

Una petición a `POST /{conjunto de datos}/events` lleva un solo evento. Compra:

```json
{
  "data": [{
    "event_name": "Purchase",
    "event_time": 1760000000,
    "event_id": "deal-<negocio>-purchase",
    "action_source": "business_messaging",
    "messaging_channel": "whatsapp",
    "user_data": { "whatsapp_business_account_id": "<cuenta de WhatsApp Business>", "ctwa_clid": "<código del clic>" },
    "custom_data": { "currency": "PEN", "value": 150.5 }
  }]
}
```

Cliente potencial calificado (opcional, apagado por defecto): igual, con `event_name: "QualifiedLead"` y **sin** `custom_data`. Si hay código de prueba, el cuerpo lleva además `test_event_code`.

Qué **no** viaja nunca: teléfono, nombre, correo, texto del chat, nota de productos, título del negocio ni identificadores internos de personas. No se usa el camino alterno de datos con hash. Un anuncio sin código de clic (por ejemplo, en Estados) queda como «No enviado» con su motivo. La moneda es la del negocio; el código de ejemplo es solo ilustrativo.

El token de Meta se guarda cifrado, igual que los demás tokens. Nunca viaja al navegador, ni aparece en respuestas, registros del servidor o `audit_log`.

## 2. Cómo se activa en una empresa

Solo el propietario ve Ajustes → Ventas a anuncios. La tarjeta tiene cuatro bloques:

1. **Token.** Por defecto se usa el token de WhatsApp. Si Meta exige otro, se guarda uno propio (de un usuario del sistema, con el permiso `whatsapp_business_manage_events`; si el conjunto de datos no aparece en el negocio, regenerarlo marcando también `business_management`). Antes de guardarlo se prueba contra Meta; un token rechazado no se guarda.
2. **Conjunto de datos.** «Buscar en Meta» lo lee de la cuenta de WhatsApp Business y lo guarda; si Meta no devuelve ninguno, se ofrece «Crear en Meta». También se puede escribir a mano (solo dígitos).
3. **Opciones.** Días de ventana desde el anuncio (1 a 30, 7 por defecto), cliente potencial calificado y código de prueba (los eventos de prueba cuentan como datos reales: borrarlo al terminar).
4. **Comprobar y activar.** «Comprobar conexión» lee el conjunto de datos con el token. Al encender se repite la comprobación; solo cuentan las ventas registradas desde ese instante.

Hace falta que la línea de WhatsApp tenga guardado el identificador de la cuenta de WhatsApp Business. Sin SQL nuevo en esta pantalla: la migración 097 ya creó las tablas.

## 3. La tarea programada

`GET /api/conversions/cron`, cada minuto, con `x-cron-secret` (ver [tareas programadas](tareas-programadas.md)). Sin ella no sale ninguna venta y, pasados 7 días, ya no se aceptan. Para saber si corre:

```sql
SELECT name, last_run_at, last_ok_at, consecutive_failures
FROM public.cron_heartbeats WHERE name = 'conversions';
```

`last_ok_at` debe tener menos de dos minutos.

## 4. Estados y motivos

| Estado | Significado | Final |
|---|---|---|
| `pending` | Espera su hora: el plazo de deshacer o un reintento | No |
| `sending` | Una pasada la tiene reservada | No |
| `sent` | Meta respondió 2xx | Sí |
| `skipped` | Una regla dice que no se envía (motivo en `reason`) | Sí |
| `cancelled` | La venta se deshizo dentro del plazo | Sí |
| `failed` | Se quiso enviar y no se pudo; el propietario puede reintentar antes de la fecha límite | Sí, salvo reintento manual |
| `unknown` | La petición pudo salir y no hubo respuesta; no se repite sola | Sí, salvo reenvío manual |

| Estado | `reason` | Cuándo |
|---|---|---|
| `skipped` | `no_contact` | El negocio no tiene contacto |
| `skipped` | `no_ad` | El contacto no tiene entrada por anuncio de Meta anterior a la venta |
| `skipped` | `outside_window` | Todas sus entradas por anuncio son más antiguas que la ventana |
| `skipped` | `ad_without_click_id` | Entrada por anuncio dentro de la ventana, pero ninguna con código de clic |
| `skipped` | `invalid_amount` | Monto no positivo o moneda que no son tres letras |
| `skipped` | `after_purchase` | Cliente potencial de un negocio cuya compra ya se envió |
| `skipped` | `deal_deleted` | El negocio se borró antes del envío |
| `skipped` | `reopened` | El negocio dejó de estar ganado antes del envío |
| `skipped` | `already_sent` | Ya hay un envío vivo de ese negocio y evento |
| `skipped` | `disabled` | El propietario apagó el envío antes de que saliera |
| `skipped` | `qualified_lead_disabled` | Se apagó la opción de cliente potencial |
| `cancelled` | `undone` | Se pulsó Deshacer |
| `failed` | `not_configured` | Falta conjunto de datos, cuenta de WhatsApp Business o token, o no se puede descifrar |
| `failed` | `token_invalid` | Meta: código 190 o 102, u `OAuthException` |
| `failed` | `permission_denied` | Meta: código 3, 10 o 200 a 299 |
| `failed` | `rejected` | Meta: código 100 u otro error definitivo; o 2xx con `events_received: 0` |
| `failed` | `retries_exhausted` | Cinco intentos con error temporal |
| `failed` | `expired` | Pasó la fecha límite (6 días y 18 horas desde la venta) |
| `unknown` | `no_response` | Tiempo agotado, conexión cortada tras conectar, 5xx sin sobre de error, o proceso muerto con la petición en curso |

## 5. Consultas para diagnosticar

Resumen de una empresa en la última semana:

```sql
SELECT status, reason, count(*)
FROM public.conversion_events
WHERE account_id = '<empresa>' AND created_at > now() - interval '7 days'
GROUP BY 1, 2 ORDER BY 3 DESC;
```

Lo que pide atención:

```sql
SELECT id, event_name, status, reason, detail, attempts, next_attempt_at,
       error_code, error_subcode, provider_trace
FROM public.conversion_events
WHERE status IN ('failed', 'unknown')
ORDER BY created_at DESC LIMIT 50;
```

## 6. Si algo va mal

- **Token caducado o revocado** (`token_invalid`): generar uno nuevo, guardarlo en la tarjeta y reintentar desde el registro antes de 7 días.
- **Muchos «sin confirmar»** (`unknown`): Meta no respondió y no se sabe si recibió la venta. No se reenvía solo, porque Meta no permite retirar un evento y podría contarse dos veces. Antes de reenviar, buscar la compra en el Administrador de eventos.
- **Apagar de urgencia una empresa** (las ventas ya enviadas no se retiran):

```sql
UPDATE public.meta_conversion_settings
SET enabled = false, enabled_at = NULL
WHERE account_id = '<empresa>';
```

  Para apagar todas, la misma sentencia sin `WHERE`, o quitar la tarea programada de Coolify. Revertir el código no apaga las empresas que ya estén encendidas: el envío no depende de la pantalla.

## 7. Guion de aceptación con cuenta real

Lo ejecuta una persona con el propietario de **una** empresa, después de desplegar el registro y el estado en el negocio. **No hay entorno de pruebas en Meta**: todo lo que se envía entra en el conjunto de datos real, también con código de prueba. Una sola empresa; ventas reales o de importe simbólico; las pruebas «destructivas» (17 y 18) como mucho una vez y, si existe, en una cuenta de WhatsApp de pruebas con su propio conjunto de datos. Anotar cada respuesta aquí, sin identificadores reales.

| # | Qué se hace | Qué debe verse | Criterio que cubre |
|---|---|---|---|
| 1 | Generar el token siguiendo los pasos de la tarjeta y guardarlo | «Token guardado». Si sale «falta el permiso», anotar el código de Meta del registro del servidor (`conversions.*`) | |
| 2 | «Buscar en Meta» | Aparece un identificador, o la oferta de crearlo. Anotar cuál de las dos y, si se crea, repetir «Buscar» para ver que devuelve el mismo | |
| 3 | Buscar ese identificador en el Administrador de eventos del negocio | Está. Si no, regenerar el token con `business_management` y repetir | comprobación 1 de la tarjeta |
| 4 | Mirar en ese conjunto de datos «Configuración»: categorías y restricciones | No hay categoría con restricciones. Si la hay, **parar** y avisar al propietario | comprobación 2 |
| 5 | Poner un código de prueba, «Comprobar conexión», encender | «Activo» | — |
| 6 | Desde un móvil, tocar un anuncio de clic a WhatsApp de la empresa y escribir | En el chat aparece la tarjeta del anuncio; la ficha dice «Vino del anuncio…»; en `attribution_events` hay fila con `ctwa_clid` | «Un chat que llega desde un anuncio guarda su clic» |
| 7 | Escribir desde otro número sin pasar por un anuncio | Ninguna fila nueva en `attribution_events` para ese contacto | «…uno sin anuncio no guarda nada» |
| 8 | En el chat del paso 6: Ganado, monto real, confirmar y **Deshacer** antes de 10 s | El negocio vuelve a como estaba. En el registro, fila «Deshecho». Nada en Meta | «Deshacer antes de 10 s cancela la venta y no envía nada» |
| 9 | Otra vez Ganado, confirmar y esperar un minuto | Formulario del negocio: «Venta enviada a Meta el … por …». Registro: «Enviado», con «Prueba». En el Administrador de eventos, pestaña de pruebas: un `Purchase` con monto y moneda (anotar si la pestaña enseña eventos de mensajería; si no, mirar «Resumen» a los 20 minutos) | «`Purchase` aparece en Probar eventos con monto y moneda»|
| 10 | Reabrir ese negocio desde el embudo y volver a marcarlo Ganado | La ventana de reabrir avisa. Tras ganar: fila nueva «No enviado: esta venta ya se había enviado». En Meta sigue habiendo **un** evento | «Marcar ganado dos veces el mismo negocio produce un solo evento» |
| 11 | Arrastrar a la columna de Ganados el negocio de otro contacto que llegó por anuncio | Pide el monto y, al minuto, «Enviado» | «Arrastrar a ganados hace lo mismo que el botón» |
| 12 | Marcar Ganado en el chat del paso 7 | Registro: «No enviado: el contacto no llegó por un anuncio» | «Venta sin anuncio: omitida con motivo visible» |
| 13 | El contacto del paso 6 toca **otro** anuncio, escribe, y se le registra otra venta | Negocio nuevo; segundo `Purchase` con otro `event_id`; en el registro, la segunda fila con cliente nuevo = no | «Recompra por otro anuncio: negocio nuevo y evento nuevo, cliente no nuevo» |
| 14 | Guardar a propósito un token revocado o sin permiso (el guardado lo rechaza: para forzarlo, revócalo en Meta **después** de guardarlo) y registrar una venta con anuncio | Registro: «Fallido: Meta no aceptó el token»; aviso en la campana del propietario. Restaurar el token y «Reintentar» → «Enviado» | «Error de Meta… fallido con aviso al administrador» (la parte de 5 intentos la cubren las pruebas automáticas: no se puede provocar un error temporal de Meta a voluntad) |
| 15 | Quitar el código de prueba | El aviso amarillo desaparece | comprobación 6 |
| 16 | Al día siguiente, en el Administrador de anuncios, columna «Meta purchases» de la campaña del paso 6 | Aparece la compra | |
| 17 | (Opcional, **una sola vez** y en una cuenta de WhatsApp de pruebas) Con el Explorador de la Graph API de Meta, enviar a mano por segunda vez el cuerpo de un envío ya aceptado: se copia de «Detalle» en el registro y se completa el `ctwa_clid` leyéndolo de `attribution_events`; mismo `event_id`, otro importe | A los 30 minutos, mirar cuántas compras cuenta «Resumen». Una → Meta conserva solo la primera copia por `event_id` (se podría reintentar los «sin confirmar»); dos → no deduplica (se deja `'hold'`) | |
| 18 | (Opcional) Activar «cliente potencial calificado» y pulsar Cotizando en un chat que llegó por anuncio | Registro: `QualifiedLead` «Enviado». Si sale «Meta rechazó el evento» con subcódigo, revisar si Meta admite ese evento | |

## 8. Lo que no se sabe todavía de Meta

Sin cuenta real de Meta no se pudo verificar:

1. **Que un usuario del sistema de una app propia puede usar `whatsapp_business_manage_events` con acceso estándar**. Si Meta exigiera acceso avanzado, ninguna empresa podría encender el envío sin revisión de su app. Lo dice la prueba 1 del guion.
2. **La forma de la respuesta de `GET /{WABA_ID}/dataset`** y si la lectura está admitida. El código acepta `{ id }` y `{ data: [{ id }] }` y, si no hay lectura, ofrece crear y permite escribirlo a mano.
3. **Qué código devuelve Meta cuando falta el permiso al leer el conjunto de datos.** Se supone 200–299, 10 o 3. Si devolviera 100, la tarjeta diría «no se pudo confirmar» en vez de «falta el permiso» y el fallo se vería en la primera venta.
4. **Si Meta deduplica por `event_id` en mensajería**. Por eso la política por defecto es no reenviar.
5. **Qué responde Meta a un `ctwa_clid` de más de 7 días, o inválido**. No afecta al diseño: no se envían fuera de la ventana de la empresa.
6. **Que `QualifiedLead` se acepta** en mensajería. Apagado por defecto.
7. **Que un 2xx sin `events_received` significa recibido.** Se trata como «Enviado».
8. **Los códigos de error de `fetch` en Node** que se toman como «no se llegó a conectar» (`ENOTFOUND`, `EAI_AGAIN`, `ECONNREFUSED`, `ENETUNREACH`, `EHOSTUNREACH`, `UND_ERR_CONNECT_TIMEOUT`): salen de `error.cause.code` de undici; no se probaron contra la versión de Node del despliegue. Cualquier código que no esté en esa lista cae del lado seguro («sin confirmar»).
9. **Que la pestaña de pruebas del Administrador de eventos enseña eventos de mensajería**. Si no, la primera venta se comprueba en «Resumen».
10. **Los nombres exactos de los menús de Meta** en español que cita la lista de comprobaciones: pueden diferir en la interfaz del propietario.
