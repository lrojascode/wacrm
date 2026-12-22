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

## Si trabajas en la copia de un colaborador

Estás en una copia si `git remote get-url origin` no apunta a `lrojascode/wacrm`. Quien te habla puede no
ser técnico: explícale cada cosa en una frase llana y no le pidas que decida detalles técnicos. Además de
todo lo anterior:

- **Empezar un cambio**: `git fetch upstream` y `git switch -c cambio/<nombre-corto> upstream/main`. Si
  falta el remoto `upstream`: `git remote add upstream https://github.com/lrojascode/wacrm.git`. Un cambio
  por rama; nunca trabajes en `main`.
- **Probar**: `pnpm dev:setup` (una vez) y la configuración `wacrm-mock` de `.claude/launch.json` (o
  `pnpm dev:mock`): nada sale a WhatsApp ni a la IA. Enséñale el resultado en el navegador, en
  `http://localhost:3000`, y dile qué pulsar. El correo y la clave de prueba los imprime `pnpm dev:setup`.
- **«Lanzar»** (también «publicar» o «enviar a Luis») es abrir un PR, nunca publicar:
  1. `pnpm typecheck`, `pnpm lint`, `pnpm test:unit` y `pnpm format:changed`; si tocaste SQL o rutas,
     también `pnpm test:db`.
  2. Commit con mensaje convencional y `git push -u origin <rama>` (a su copia).
  3. `gh pr create --repo lrojascode/wacrm --base main --head <su-usuario>:<rama> --body-file <archivo>`,
     con título convencional. El archivo es `.github/pull_request_template.md` relleno en lenguaje llano
     (escríbelo fuera del repositorio, en una carpeta temporal). Marca en «Qué toca este cambio» la casilla
     de cada categoría que toquen los archivos (lista en `scripts/ci/rutas-sensibles.mjs`): la comprobación
     «Rutas sensibles declaradas» falla si falta una.
  4. Dale el enlace del PR y un resumen de dos líneas para que avise al mantenedor.
- **Nunca**: fusionar un PR; hacer push a `main` de nadie; pedir, aceptar o escribir claves, contraseñas o
  archivos `.env`; conectarte a un Supabase que no sea el local; activar Actions en su copia; abrir un PR
  contra un repositorio que no sea `lrojascode/wacrm`.
- **Avisa antes de seguir** si el cambio necesita tocar la base de datos (`supabase/`), el acceso
  (`src/lib/auth/`, `src/lib/supabase/`, `src/proxy.ts`), el despliegue (`.github/`, `scripts/`,
  `Dockerfile`), estas reglas (`.claude/`, `AGENTS.md`) o dependencias (`package.json`): dile por qué,
  hazlo solo si es imprescindible y decláralo en el PR.
- **Cambios pedidos en la revisión**: `gh pr view <n> --repo lrojascode/wacrm --comments`, corrige en la
  misma rama y vuelve a hacer push; el PR se actualiza solo.
- **«Apaga todo»**: detén por su PID el servidor que arrancaste y ejecuta `supabase stop` (conserva los
  datos locales).
- **En la nube** (claude.ai/code, `CLAUDE_CODE_REMOTE=true`) no hay nada instalado de antemano y él no
  instala nada: prepáralo tú.
  - Si faltan, instala Node 24, pnpm (`corepack enable`), las dependencias (`pnpm install
    --frozen-lockfile`) y la CLI de Supabase 2.117.0: el binario de su publicación oficial en GitHub,
    comprobado con el archivo de sumas de esa versión.
  - No puede abrir tu `localhost`: enséñale capturas de escritorio y de móvil hechas con Playwright. Si
    Supabase no arranca o las capturas no se ven, dilo, describe el cambio y sigue; lo verá en la web de
    pruebas.
  - Si no hay `gh` o no tiene sesión, no la pidas. Haz push de la rama y dale el enlace
    `https://github.com/lrojascode/wacrm/compare/main...<su-usuario>:<rama>?expand=1` y el texto del PR
    para pegar. Para la revisión, pídele que pegue los comentarios.
- Si algo falla y no sabes arreglarlo sin saltarte una regla, para y dile que escriba al mantenedor con el
  mensaje de error copiado.
