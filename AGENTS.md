<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# WACRM: cómo trabajar aquí

CRM multiempresa para WhatsApp. Visión general en `docs/architecture/README.md`; entorno y comandos en
`docs/desarrollo.md`. El repositorio es **público**.

## Comandos

| Qué | Comando |
|---|---|
| Preparar el entorno local | `pnpm dev:setup`, luego `pnpm dev` (o `pnpm dev:mock`, sin tráfico externo) |
| Tipos y lint | `pnpm typecheck`, `pnpm lint` |
| Pruebas sin base | `pnpm test:unit` |
| Pruebas con base real | `pnpm test:db` (necesita Supabase local; `docs/testing/db.md`) |
| Navegador | `pnpm test:e2e` (cierra antes `pnpm dev`; no lo lances sin que te lo pidan) |
| Formato | `pnpm format:changed`: solo lo que cambias; no uses `pnpm format` |
| Tras una migración | `scripts/deploy/bundle-migrations.sh` y `pnpm gen:types` |
| Tras cambiar dependencias | `pnpm licenses` |

Usa pnpm: `npm install` se rechaza.

## Reglas que no se saltan

- **Aislamiento por empresa.** Todo dato lleva `account_id`. Una consulta con el cliente de servicio
  (`supabaseAdmin()`) salta RLS: filtra por `account_id` a mano. `user_id` es solo el autor y puede
  faltar.
- **Una ruta nueva declara su acceso** (`withRoute`, `requireRole`, `requirePermission` o
  `requireApiKey`) y se añade a `src/lib/api/route-access/cases.ts`.
- **Las migraciones se aplican a mano** en producción, antes del código que las necesita; el código
  anterior tiene que seguir funcionando con ellas. Son idempotentes, transaccionales, con
  `SET search_path` en las funciones `SECURITY DEFINER` y `REVOKE`/`GRANT` explícitos. No edites una
  migración ya aplicada ni `docs/deploy/*.sql` a mano (se regeneran).
- **`main` se despliega sola** (Coolify). No hagas push ni merge a `main` sin que lo pidan.
- **Primero la prueba**: un arreglo trae una prueba que falla sin él.
- **Nada que explique cómo aprovechar un fallo** en commits, comentarios o pruebas: describe la regla
  que se cumple. Ningún nombre de cliente, dominio de producción, clave ni dato personal.
- **Procesos**: arranca solo lo que vayas a parar, y detén ese proceso por su PID. Nunca `pkill` ni
  `killall`.
- Textos de la interfaz en `messages/es.json`, `en.json` y `ko.json`. Documentos y pruebas nuevos, en
  español.

## Si trabajas con un colaborador

Trabajas con un colaborador si `git config wacrm.colaborador` devuelve `true` o si `origin` no es
`lrojascode/wacrm`. Quien te habla puede no ser técnico: explícale cada cosa en una frase llana y no le
pidas que decida detalles técnicos. Además de todo lo anterior:

- **Empezar un cambio**: `git fetch origin` y `git switch -c cambio/<nombre-corto> --no-track origin/main`.
  Un cambio por rama; nunca trabajes en `main` ni hagas cambios directamente en `staging`.
- **Probar en su ordenador**: `pnpm dev:setup` (una vez) y `pnpm dev:mock`: nada sale a WhatsApp ni a la IA.
  Enséñale el resultado en `http://localhost:3000` y dile qué pulsar. El correo y la clave de prueba los
  imprime `pnpm dev:setup`.
- **«Súbelo»** es llevar el cambio a la web de pruebas:
  1. `pnpm typecheck`, `pnpm lint`, `pnpm test:unit` y `pnpm format:changed`; si tocaste SQL o rutas, también
     `pnpm test:db`: no añadas fallos a los que ya tenga `main`.
  2. Commit con mensaje convencional y `git push -u origin cambio/<nombre-corto>`.
  3. `git fetch origin`, `git switch staging`, `git merge --ff-only origin/staging`, `git merge origin/main` y
     `git merge cambio/<nombre-corto>`. Si hay un conflicto que no sea evidente, `git merge --abort` y avisa.
  4. `git push origin staging` y vuelve a su rama. Tarda unos minutos en verse. Si el cambio trae migración,
     comprueba con `gh run list --workflow staging.yml` que se aplicó.
- **«Proponlo a Luis»** (también «lánzalo» o «publícalo») es abrir un PR de `cambio/<nombre-corto>` a `main`,
  nunca de `staging`: `gh pr create --base main --body-file <archivo>`, con título convencional. El archivo es
  `.github/pull_request_template.md` relleno en lenguaje llano, fuera del repositorio. Marca la casilla de
  cada categoría que toquen los archivos (`scripts/ci/rutas-sensibles.mjs`). Dale el enlace y dos líneas para
  que avise al mantenedor.
- **Base de datos**: solo si es imprescindible, y explícale antes por qué. Una migración nueva con el
  siguiente número libre en `origin/main` y en `origin/staging`, probada en el Supabase local. Al subir a
  `staging` se aplica sola allí. Una vez subida no se edita: se corrige con otra. No borra ni renombra nada
  que use el código actual.
- **Nunca**: fusionar un PR; hacer push a `main`; borrar o reescribir ramas de otros; pedir, aceptar o
  escribir claves, contraseñas o archivos `.env`; conectarte a un Supabase que no sea el local; cambiar
  `.github/` sin que el mantenedor lo pida; usar datos reales de clientes.
- **Avisa antes de seguir** si el cambio toca el acceso (`src/lib/auth/`, `src/lib/supabase/`,
  `src/proxy.ts`), `scripts/`, `Dockerfile`, estas reglas (`.claude/`, `AGENTS.md`) o dependencias
  (`package.json`): dile por qué y decláralo en el PR.
- **Cambios pedidos en la revisión**: `gh pr view <n> --comments`, corrige en la misma rama y haz push; el
  PR se actualiza solo. Para verlo en la web de pruebas, «súbelo» otra vez.
- **«Apaga todo»**: detén por su PID el servidor que arrancaste y ejecuta `supabase stop` (conserva los
  datos locales).
- Si algo falla y no sabes arreglarlo sin saltarte una regla, para y dile que escriba al mantenedor con el
  mensaje de error copiado.
