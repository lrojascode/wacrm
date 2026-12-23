#!/usr/bin/env node
/**
 * Guardia de Claude Code para este repositorio (hook PreToolUse de
 * .claude/settings.json).
 *
 * Recibe por la entrada estándar la llamada que el agente va a hacer y responde:
 *   - "deny": esa llamada no la hace un agente en este repositorio;
 *   - "ask": solo en el equipo de un colaborador, pide confirmación con una frase llana;
 *   - nada: no opina y siguen las reglas normales de permisos.
 *
 * Es una barandilla, no una barrera. La protección de producción está en las reglas
 * de `main` en GitHub y en que ninguna copia de trabajo tiene claves reales. Si este
 * archivo falla, la llamada sigue adelante.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { pathToFileURL } from 'node:url';

import { categoriasTocadas } from '../../scripts/ci/rutas-sensibles.mjs';

/**
 * Repositorio del mantenedor. Es el equipo de un colaborador si `origin` es otro
 * o si está puesto `git config wacrm.colaborador true`.
 */
export const REPO_PRINCIPAL = 'lrojascode/wacrm';

const re = (fuente) => new RegExp(fuente, 'i');
/** Resto de un mismo comando: no salta a otro por `;`, `&`, `|` ni salto de línea. */
const R = String.raw`[^\n;&|]*`;
/** Inicio de un comando: principio de línea o tras un separador. */
const I = String.raw`(?:^|[\s;&|(])`;
/** `git`, sus opciones globales y el subcomando. El texto de un mensaje no cuenta. */
const git = (sub) =>
  String.raw`${I}git(?:\s+(?:-C\s+\S+|-c\s+\S+|--[\w-]+(?:=\S+)?))*\s+${sub}\b`;
/** `supabase` como orden (también con ruta delante), no como nombre de carpeta. */
const SB = String.raw`(?:^|[\s;&|(/])supabase\s+`;

const EMPUJA = re(git('push'));
const CONFIRMA = re(git('commit'));

/** Llamadas de terminal que un agente no hace nunca aquí: [expresión, motivo]. */
const NEGADOS = [
  [
    re(
      git('push') +
        R +
        String.raw`(\s--force|\s-[a-z]*f[a-z]*(?=\s|$)|\s\+[\w./:-]+)`
    ),
    'No se fuerza un push: reescribe el historial que comparten los demás.',
  ],
  [
    re(git('push') + R + String.raw`[\s:/](main|master)(?=[\s"']|$)`),
    'No se hace push a main: el cambio se entrega con un PR.',
  ],
  [
    re(git('reset') + R + String.raw`--hard\b`),
    'git reset --hard borra trabajo sin guardar. Busca otra forma o pregunta.',
  ],
  [re(git('clean')), 'git clean borra archivos sin guardar. Pregunta antes.'],
  [
    re(git('checkout') + R + String.raw`\s--(\s|$)`),
    'git checkout -- descarta cambios sin guardar. Pregunta antes.',
  ],
  [
    re(git('stash') + String.raw`\s+(drop|clear)\b`),
    'No se borra trabajo guardado en el stash.',
  ],
  [
    re(git('(filter-branch|filter-repo)')),
    'No se reescribe el historial del repositorio.',
  ],
  [
    re(I + String.raw`gh\s` + R + String.raw`\bpr\s+merge\b`),
    'Un agente no fusiona PR: fusionar publica en producción y lo decide el mantenedor.',
  ],
  [
    re(
      I +
        String.raw`gh\s` +
        R +
        String.raw`\bapi\b` +
        R +
        String.raw`/merges?\b`
    ),
    'Un agente no fusiona PR: fusionar publica en producción y lo decide el mantenedor.',
  ],
  [
    re(I + String.raw`gh\s+(secret|variable)\s+(set|delete|remove)\b`),
    'Los secretos y variables de GitHub los gestiona el mantenedor a mano.',
  ],
  [
    re(
      I +
        String.raw`gh\s+repo\s+(delete|edit|rename|archive|unarchive|transfer|deploy-key)\b`
    ),
    'Los ajustes del repositorio los cambia el mantenedor a mano.',
  ],
  [
    re(I + String.raw`gh\s+workflow\s+(run|enable|disable)\b`),
    'Los flujos de GitHub Actions los lanza o cambia el mantenedor.',
  ],
  [
    re(I + String.raw`gh\s+auth\s+(token|refresh)\b`),
    'No se muestran ni se amplían las credenciales de GitHub.',
  ],
  [
    re(
      SB +
        String.raw`(login|link|unlink|projects|orgs|secrets|branches|sso|domains)\b`
    ),
    'Aquí solo se usa el Supabase local. Los proyectos remotos los toca el mantenedor a mano.',
  ],
  [
    re(SB + String.raw`db\s+(push|remote)\b`),
    'Las migraciones no se empujan a un proyecto remoto: se aplican a mano (docs/deploy/README.md).',
  ],
  [
    re(SB + String.raw`migration\s+repair\b`),
    'El historial de migraciones remoto no se toca desde un agente.',
  ],
  [
    re(SB + String.raw`functions\s+(deploy|delete)\b`),
    'No se despliega nada en un proyecto remoto de Supabase.',
  ],
  [
    re(SB + R + String.raw`--(linked|project-ref)\b`),
    'Aquí solo se usa el Supabase local, no un proyecto enlazado.',
  ],
  [
    re(String.raw`(?<![\w.-])[a-z0-9-]+\.supabase\.co\b|pooler\.supabase\.com`),
    'Esa orden nombra un proyecto remoto de Supabase. Aquí solo se usa el local.',
  ],
  [
    re(
      String.raw`(?:^|[\s'"=/<>(])\.env(?:\.(?!local\.example\b|example\b)[\w-]+(?:\.[\w-]+)*)?(?=$|[\s'";|&)<>*?\[{])`
    ),
    'Los archivos .env guardan claves: un agente no los lee ni los escribe. El local lo crea `pnpm dev:setup`.',
  ],
  [
    re(I + String.raw`(pkill|killall)\b`),
    'Nunca pkill ni killall: detén solo el proceso que arrancaste, por su PID.',
  ],
  [
    re(String.raw`\b(curl|wget)\b[^\n;&]*\|\s*(sudo\s+)?(ba|z|da)?sh\b`),
    'No se ejecuta directamente algo descargado de Internet.',
  ],
  [
    re(
      I +
        String.raw`docker\s+((system|volume|image|container|builder|network)\s+prune|volume\s+rm)\b`
    ),
    'No se borran datos de Docker que pueden ser de otro proyecto.',
  ],
  [
    re(I + String.raw`(npm|pnpm|yarn)\s+publish\b`),
    'Este proyecto no se publica como paquete.',
  ],
];

const GH_API = re(I + String.raw`gh\s` + R + String.raw`\bapi\b`);
const GH_ESCRIBE = re(
  String.raw`\s(-X|--method)[\s=]+(?!GET\b)\w+|\s(-f|-F|--field|--raw-field|--input)(\s|=)`
);
const GH_BORRA = re(String.raw`\s(-X|--method)[\s=]+DELETE\b`);
const GH_AJUSTES = re(
  String.raw`/(rulesets|protection|collaborators|hooks|keys|environments|actions/(secrets|variables|permissions)|dependabot/secrets|git/refs|transfer)\b`
);

const DEPENDENCIAS = re(
  I + String.raw`(pnpm\s+(add|remove|rm|update|up|upgrade|dlx|import)\b|npx\s)`
);

const LOCAL = /^(127\.0\.0\.1|localhost|::1|\[::1\])$/i;
const POSTGRES = re(I + String.raw`(psql|pg_dump|pg_dumpall|pg_restore)\b`);

/** Máquinas a las que apunta la orden: direcciones postgres, --db-url y -h/--host. */
function maquinas(comando) {
  const encontradas = [];
  for (const m of comando.matchAll(/postgres(?:ql)?:\/\/[^\s"']+/gi)) {
    try {
      encontradas.push(new URL(m[0]).hostname);
    } catch {
      encontradas.push('desconocida');
    }
  }
  for (const m of comando.matchAll(/\s(?:-h|--host)[\s=]+["']?([^\s"']+)/g))
    encontradas.push(m[1]);
  return encontradas;
}

const TEMPORAL =
  /^(\/tmp\/|\/private\/tmp\/|\/var\/folders\/|\/private\/var\/folders\/)/;
const CARPETA_PROPIA =
  /^(~|\$HOME|\$\{HOME\}|\.|\*|\.git|src|supabase|supabase\/migrations|docs|scripts|\.github|\.claude|messages|public|e2e)$/;

function destinoPeligroso(destino) {
  const limpio = destino.replace(/\/+$/, '');
  if (limpio === '') return true;
  if (CARPETA_PROPIA.test(limpio)) return true;
  if (limpio.includes('..')) return true;
  if (limpio.startsWith('~') || limpio.startsWith('$HOME')) return true;
  return limpio.startsWith('/') && !TEMPORAL.test(destino);
}

/** `rm` recursivo sobre una carpeta del proyecto, el directorio personal o una ruta absoluta. */
function borradoPeligroso(comando) {
  for (const trozo of comando.split(/[\n;&|]+/)) {
    const palabras = trozo
      .trim()
      .split(/\s+/)
      .map((palabra) => palabra.replace(/^["']|["']$/g, ''));
    const i = palabras.findIndex((p) => p === 'rm' || p.endsWith('/rm'));
    if (i === -1 || palabras[i - 1] === 'git') continue;
    const resto = palabras.slice(i + 1);
    const recursivo = resto.some(
      (p) => /^-[a-zA-Z]*[rR]/.test(p) || p === '--recursive'
    );
    if (!recursivo) continue;
    if (resto.filter((p) => !p.startsWith('-')).some(destinoPeligroso))
      return true;
  }
  return false;
}

const negar = (motivo) => ({ decision: 'deny', motivo });
const preguntar = (motivo) => ({ decision: 'ask', motivo });

function decidirTerminal(comando, contexto) {
  for (const [expresion, motivo] of NEGADOS)
    if (expresion.test(comando)) return negar(motivo);

  if (GH_API.test(comando)) {
    if (GH_BORRA.test(comando))
      return negar('Un agente no borra nada en GitHub por la API.');
    if (GH_ESCRIBE.test(comando) && GH_AJUSTES.test(comando))
      return negar(
        'Los ajustes, reglas y secretos de GitHub los cambia el mantenedor a mano.'
      );
  }

  const destinos = maquinas(comando);
  if (
    (POSTGRES.test(comando) || /--db-url/.test(comando)) &&
    destinos.some((maquina) => !LOCAL.test(maquina))
  )
    return negar('Esa orden apunta a una base de datos que no es la local.');

  if (borradoPeligroso(comando))
    return negar(
      'Ese borrado alcanza una carpeta del proyecto, tu carpeta personal o una ruta absoluta. Borra con una ruta relativa y concreta.'
    );

  const enMain = () => ['main', 'master'].includes(contexto.rama());
  if (CONFIRMA.test(comando) && enMain())
    return negar(
      'Estás en main. Crea antes una rama: git switch -c cambio/<nombre-corto>.'
    );
  if (EMPUJA.test(comando)) {
    if (enMain())
      return negar(
        'Estás en main. El cambio se entrega desde una rama, con un PR.'
      );
    if (contexto.esColaborador())
      return preguntar(
        'Vas a subir tu cambio a GitHub. Puede verse en la web de pruebas, pero no llega al CRM real hasta que el mantenedor lo aprueba. ¿Lo subo?'
      );
  }
  if (DEPENDENCIAS.test(comando) && contexto.esColaborador())
    return preguntar(
      'Esto añade o cambia una pieza externa del proyecto, o ejecuta un programa descargado. Quien revisa tiene que saberlo. Si no lo pediste tú, responde que no.'
    );
  return null;
}

const ENTORNO = /(^|\/)\.env(\.(?!local\.example$|example$)[\w.-]+)?$/;

function decidirArchivo(absoluta, contexto) {
  const ruta = relative(contexto.raiz, absoluta).replaceAll('\\', '/');
  if (ruta === '' || ruta.startsWith('..')) return null;
  if (ENTORNO.test(ruta))
    return negar(
      'Los archivos .env guardan claves: un agente no los escribe. El local lo crea `pnpm dev:setup`.'
    );
  if (/^docs\/deploy\/[^/]+\.sql$/.test(ruta))
    return negar(
      'Los .sql de docs/deploy se generan con scripts/deploy/bundle-migrations.sh; no se editan a mano.'
    );
  if (
    /^supabase\/migrations\/[^/]+\.sql$/.test(ruta) &&
    contexto.existeEnMain(ruta)
  )
    return negar(
      'No se edita una migración que ya existe: crea una nueva con el siguiente número.'
    );
  if (contexto.esColaborador()) {
    const [categoria] = categoriasTocadas([ruta]);
    if (categoria)
      return preguntar(
        `Este archivo ${categoria.aviso}. Está permitido si el cambio lo necesita, pero quien revisa tiene que saberlo: quedará marcado en el PR. Si no lo pediste tú, responde que no.`
      );
  }
  return null;
}

/**
 * @param {{ herramienta: string, entrada: Record<string, unknown> }} llamada
 * @param {{ esColaborador: () => boolean, rama: () => string, existeEnMain: (ruta: string) => boolean, raiz: string }} contexto
 * @returns {{ decision: 'deny' | 'ask', motivo: string } | null}
 */
export function decidir(llamada, contexto) {
  const entrada = llamada.entrada ?? {};
  if (llamada.herramienta === 'Bash') {
    return typeof entrada.command === 'string'
      ? decidirTerminal(entrada.command, contexto)
      : null;
  }
  if (
    ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(llamada.herramienta)
  ) {
    const archivo = entrada.file_path ?? entrada.notebook_path;
    return typeof archivo === 'string'
      ? decidirArchivo(archivo, contexto)
      : null;
  }
  return null;
}

function contextoReal(raiz) {
  const orden = (argumentos) =>
    spawnSync('git', argumentos, { cwd: raiz, encoding: 'utf8' });
  const una = (calcula) => {
    let valor;
    return () => (valor ??= calcula());
  };
  return {
    raiz,
    esColaborador: una(() => {
      const marca = orden(['config', '--get', '--bool', 'wacrm.colaborador']);
      if (marca.stdout?.trim() === 'true') return true;
      const origen = orden(['config', '--get', 'remote.origin.url']);
      if (origen.status !== 0) return false;
      const limpio = origen.stdout
        .trim()
        .toLowerCase()
        .replace(/\.git$/, '');
      return !limpio.endsWith(REPO_PRINCIPAL.toLowerCase());
    }),
    rama: una(() => orden(['branch', '--show-current']).stdout?.trim() ?? ''),
    existeEnMain: (ruta) =>
      ['upstream/main', 'origin/main', 'main'].some(
        (ref) => orden(['cat-file', '-e', `${ref}:${ruta}`]).status === 0
      ),
  };
}

function main() {
  let respuesta = null;
  try {
    const llamada = JSON.parse(readFileSync(0, 'utf8'));
    const raiz = process.env.CLAUDE_PROJECT_DIR || llamada.cwd || process.cwd();
    respuesta = decidir(
      { herramienta: llamada.tool_name, entrada: llamada.tool_input },
      contextoReal(raiz)
    );
  } catch {
    // Una guardia rota no debe parar el trabajo: la barrera real está en GitHub.
  }
  if (respuesta)
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: respuesta.decision,
          permissionDecisionReason: respuesta.motivo,
        },
      })
    );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
