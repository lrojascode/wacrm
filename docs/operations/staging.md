# Entorno de pruebas (staging)

Una copia del CRM con datos inventados donde se prueba un PR y se ensaya su migración antes de fusionarlo.
Fusionar a `main` publica en producción ([coolify](../deploy/coolify.md)); staging no publica nada.

Aquí no figuran el dominio, el identificador del proyecto ni ninguna clave: el repositorio es público. Esos
valores están en el gestor de contraseñas, en la entrada «wacrm staging».

## Qué es

| Pieza | Cómo está montada |
|---|---|
| Rama | `staging`. Cada push a ella actualiza la web de pruebas. `main` solo despliega producción |
| Aplicación `wacrm-staging` en Coolify | Mismo proyecto que producción, **entorno `staging`**, mismo servidor. Origen *Public Repository*, Nixpacks, puerto 3000 |
| Proyecto de Supabase `wacrm-staging` | Plan gratuito, misma región que producción, altas públicas cerradas, datos inventados |
| Dirección | `https://staging-wacrm.<IP del servidor>.sslip.io`: un nombre de `sslip.io` que resuelve solo a la IP del servidor, sin tocar DNS. El servidor no tiene dominio comodín configurado |
| Puerta de entrada | *HTTP Basic Authentication* de Coolify (aplicación → *General* → *Authentication*), usuario `equipo` |
| WhatsApp | Sin línea real: una línea ficticia y mensajes entrantes simulados (abajo) |
| IA | Sin clave. Si un cambio la necesita, se pega en *Ajustes → Asistente de IA* de la empresa de staging, con tope de gasto propio |

Ajustes de la aplicación en Coolify:

- *Advanced → Auto deploy*: **Deploy on push (webhooks)**. GitHub tiene **dos** webhooks `push` a la misma
  dirección de Coolify (*Webhooks → Manual Git webhooks → GitHub*), cada uno con el secreto de su aplicación:
  Coolify solo despliega la aplicación cuyo secreto firma el aviso y cuya rama coincide. El secreto de staging
  lo genera Coolify (*Generate*) y va también al webhook de GitHub; nunca se reutiliza el de producción.
- *Preview Deployments*: apagadas.
- *Healthcheck*: activado, `GET /api/health`, puerto 3000, código 200, intervalo 30 s, 3 intentos, espera inicial 20 s.
- *Resource Limits*: memoria 1 GB.
- *Domains*: `https`, *Noindex*. La aplicación ya pide no indexarse.

## Variables

Todas **propias de staging**, nunca copiadas de producción. Se pegan en *Environment Variables → Developer View*.

| Variable | Valor |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | La del proyecto de staging |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | La del proyecto de staging (clave `anon`) |
| `SUPABASE_SERVICE_ROLE_KEY` | La del proyecto de staging (clave `service_role`) |
| `ENCRYPTION_KEY` | Nueva: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. La de desarrollo no vale: producción la rechaza |
| `META_APP_SECRET` | Nueva: `openssl rand -hex 32`. Firma los mensajes simulados |
| `AUTOMATION_CRON_SECRET` | Nueva: `openssl rand -hex 32` |
| `NEXT_PUBLIC_SITE_URL` | `https://<dirección de staging>` |
| `NEXT_PUBLIC_APP_LOCALE` | `es` |
| `WHATSAPP_TEMPLATES_DRY_RUN` | `true` |

**No se ponen:** `E2E_PROVIDER_MOCKS`, `OPS_ALERT_WEBHOOK_URL` (las alertas de staging no van al canal de
producción), `OPERATOR_ACCOUNT_ID`, ni ninguna clave de producción.

## Montarlo de cero

1. **Supabase.** Proyecto nuevo `wacrm-staging`, plan gratuito, misma región que producción. En el editor SQL,
   `docs/deploy/full-install.sql` de `main` entero. Después, de `docs/deploy/check-applied.sql`, el bloque
   `WITH checks AS (` … `ORDER BY c.release;`: todo `APPLIED` (la fila `~ cierre de credenciales` no tiene
   versión y sale «sin registrar»).
2. **Autenticación.** *Sign In / Providers → Allow new users to sign up*: apagado. *URL Configuration*:
   *Site URL* = la dirección de staging y *Redirect URLs* = `https://<dirección de staging>/**`. *Email
   provider* no se toca.
3. **Usuarios.** Dos dueños con correos de `example.com`, confirmados: uno para «Empresa Demo» y otro para
   «Otra Empresa». Con las altas cerradas se crean con la API de administración (`auth.admin.createUser`,
   `email_confirm: true`) o con *Authentication → Users → Add user* y *Auto Confirm*. La empresa de cada uno
   la crea el disparador `on_auth_user_created`: no hace falta entrar antes.
4. **Datos.** Un bloque SQL que comprueba que la base tiene menos de 50 contactos, renombra las dos empresas y
   crea en «Empresa Demo» ocho contactos y chats inventados (teléfonos `+1 202 555 01xx`, reservados para
   ficción), dos etiquetas, dos productos del catálogo y una cotización en borrador (con
   `public.save_quote_draft`); en «Otra Empresa», un solo chat, para comprobar el aislamiento.
5. **Coolify.** En el proyecto de producción, *New Environment* `staging` → *New Resource* → *Public Git
   Repository* con la rama `main`. Coolify propone el `Dockerfile`: se cambia a **Nixpacks**, como
   producción. Después, los ajustes de «Qué es», las variables y la puerta.
6. **Webhook.** *Webhooks → GitHub → Generate*; en GitHub, *Settings → Webhooks → Add webhook* con la misma
   dirección que el de producción, `application/json`, solo `push` y ese secreto. GitHub manda un `ping` al
   crearlo; la prueba real es el siguiente push a `main` (en *Recent Deliveries*, la respuesta nombra
   `wacrm-staging` y «Deployment queued»).
7. **Tareas programadas.** Las nueve de [tareas programadas](tareas-programadas.md), **sin** la del respaldo:
   `jobs`, `automations`, `conversions`, `scheduled-messages`, `calls` (con `method:'POST'`), `ai-summary` (las
   seis `* * * * *`), `flows` (`*/5 * * * *`), `ads-sync` (`0 9 * * *`) y `maintenance` (`30 8 * * *`). El
   comando es el del documento, *Run in a shell*, contenedor vacío y *timeout* 300. Llaman a `127.0.0.1`
   dentro del contenedor, así que la puerta no las bloquea. Además mantienen activo el proyecto gratuito de
   Supabase, que se pausa tras una semana sin uso. Si aparece una ruta `cron` nueva, se programa aquí también.
8. **Desplegar.** *Deploy* y esperar a «Healthy». En el editor SQL de staging, `public.cron_heartbeats` se va
   llenando.

## WhatsApp simulado

1. En el editor SQL de staging, una fila en `whatsapp_config` de «Empresa Demo» con un `phone_number_id`
   inventado y `status = 'connected'`. El `access_token` tiene que estar cifrado con la `ENCRYPTION_KEY` de
   staging (formato de `src/lib/whatsapp/encryption.ts`), porque el webhook lo descifra al recibir. Se cifra un
   texto falso: los envíos a Meta fallan, que es lo que se quiere.
2. En Coolify → `wacrm-staging` → *Terminal*:

   ```bash
   node scripts/dev/simulate-inbound.mjs --phone-number-id <el inventado> \
     --name "Ana" --text "Hola" --url http://127.0.0.1:3000/api/whatsapp/webhook
   ```

   Toma `META_APP_SECRET` del contenedor. Desde fuera, la puerta responde 401.

## Migraciones

`.github/workflows/staging.yml` aplica en cada push a `staging` las migraciones que le faltan a esa base, desde
la 108 (`scripts/db/migrar-staging.mjs`). Usa el secreto `STAGING_DB_URL` del entorno `staging` de GitHub, que solo
esa rama puede leer: la cadena *Session pooler* del proyecto `wacrm-staging`. Si una falla, `/api/health`
responde 503 y Coolify conserva la versión anterior.

Una migración ya subida a `staging` no se edita: se corrige con otra. En producción se siguen aplicando a mano
y antes de fusionar.

## Subir un cambio

El cambio vive en su rama, que sale de `main`, y se mezcla en `staging`:

```bash
git fetch origin && git switch staging && git merge --ff-only origin/staging
git merge origin/main && git merge cambio/<nombre> && git push origin staging
```

A `main` llega con un PR desde `cambio/<nombre>`, nunca desde `staging`. Solo el mantenedor puede fusionarlo:
lo exige la regla «main solo mantenedor» de GitHub.

Para vaciar `staging` de cambios descartados: `git revert -m 1 <mezcla>` y push. Si traían migración, ver
«Recrear la base».

## Recrear la base

Si una migración pegada en staging se cambia o se abandona antes de fusionar, la base de staging deja de
parecerse a producción. No se deshace con SQL a mano: se crea un proyecto de Supabase nuevo, se repiten los
pasos 1 a 4 de «Montarlo de cero» y se cambian en Coolify las tres variables de Supabase. Son unos 15 minutos.

Si el proyecto gratuito se pausa: *Restore project* en el panel de Supabase.

## Qué no se hace nunca

- Copiar a staging datos, usuarios o claves de producción.
- Activar `E2E_PROVIDER_MOCKS` en Coolify.
- Apuntar la app de Meta de producción a staging.
- Dar cuentas de Coolify o de Supabase a colaboradores: tienen un usuario de la aplicación, la contraseña de la
  puerta y permiso de escritura en GitHub, que no alcanza a `main`.
- Guardar un secreto de producción fuera del entorno `produccion` de GitHub: quien escribe en el repositorio
  puede leer los secretos generales.
- Activar las vistas previas de PR de Coolify: construirían código de un fork en el servidor.

## Flujo de un cambio

| # | Quién | Qué |
|---|---|---|
| 1 | Colaborador | Pide el cambio a Claude Code y lo prueba en su ordenador con `pnpm dev:mock` |
| 2 | Colaborador | «Súbelo»: su agente pasa las comprobaciones y mezcla la rama en `staging` |
| 3 | GitHub y Coolify | Aplican las migraciones nuevas en staging y despliegan la web de pruebas |
| 4 | Colaborador | Lo prueba en la web de pruebas y pide «proponlo a Luis»: PR a `main` |
| 5 | GitHub | CI y E2E del PR |
| 6 | Mantenedor | Revisa el PR; mira con más cuidado `.github/`, `.claude/`, `AGENTS.md`, `scripts/` y `package.json` |
| 7 | Los dos | Correcciones en la misma rama y otra vez a `staging` |
| 8 | Mantenedor | Si hay migración: copia de seguridad, SQL en producción y `check-applied.sql` |
| 9 | Mantenedor | *Squash and merge* (publica) y verifica producción: «Healthy» en Coolify y `/api/health` en 200 |

## Volver atrás

Si el código nuevo falla y la migración solo añadía:

1. Coolify → aplicación de producción → *Rollback* → la imagen anterior.
2. *Advanced → Auto deploy* → *Manual deployments only*, para que el siguiente push no vuelva a publicarlo.
3. GitHub → el PR fusionado → *Revert* → PR de reversión → fusionar.
4. *Auto deploy* otra vez en *Deploy on push*.

La migración aplicada se queda: el código anterior funciona con ella. No se revierte si el despliegue no llegó a
arrancar (Coolify ya conservó la versión anterior), si el fallo es de configuración o de datos, o si la versión
nueva ya escribió datos que la anterior no entiende: entonces se arregla hacia delante.
