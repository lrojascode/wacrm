#!/usr/bin/env node
/**
 * Rutas sensibles: las partes del repositorio cuyo cambio debe conocer quien revisa.
 *
 * Una sola lista para tres usos:
 *   - la comprobación «Rutas sensibles declaradas» de los PR
 *     (.github/workflows/rutas-sensibles.yml): compara los archivos del PR con las
 *     casillas marcadas en su descripción;
 *   - la guardia del agente (.claude/hooks/guardia.mjs);
 *   - .github/CODEOWNERS, que una prueba mantiene igual que esta lista.
 *
 *   node scripts/ci/rutas-sensibles.mjs <archivo con una ruta por línea>
 *
 * Variables: CUERPO_PR (descripción del PR) y AUTOR_PR (quién lo abrió).
 * Sale con 1 si falta marcar alguna casilla.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * `casilla` es el texto en negrita de la plantilla de PR; `aviso` completa la frase
 * «Este archivo …». Una ruta que termina en `/` es una carpeta entera; si no, un
 * archivo exacto.
 */
export const CATEGORIAS = [
  {
    id: 'base-de-datos',
    casilla: 'Base de datos',
    aviso: 'cambia la base de datos',
    rutas: ['supabase/', 'docs/deploy/', 'src/types/database.ts'],
  },
  {
    id: 'mensajes',
    casilla: 'Mensajes y llamadas a clientes',
    aviso: 'cambia cómo se envían mensajes, llamadas o datos de clientes',
    rutas: [
      'src/lib/whatsapp/',
      'src/app/api/whatsapp/',
      'src/lib/automations/',
      'src/app/api/automations/',
      'src/lib/flows/',
      'src/app/api/flows/',
      'src/lib/jobs/',
      'src/app/api/jobs/',
      'src/lib/ai/',
      'src/app/api/ai/',
      'src/lib/calls/',
      'src/app/api/calls/',
      'src/lib/scheduled-messages/',
      'src/app/api/scheduled-messages/',
      'src/lib/quotes/',
      'src/app/api/quotes/',
      'src/lib/conversions/',
      'src/app/api/conversions/',
      'src/app/api/deals/[id]/conversions/',
      'src/lib/business-hours/',
      'src/lib/webhooks/',
    ],
  },
  {
    id: 'acceso',
    casilla: 'Acceso y permisos',
    aviso: 'cambia quién puede entrar o ver datos',
    rutas: [
      'src/lib/supabase/',
      'src/lib/auth/',
      'src/proxy.ts',
      'src/lib/api/route-access/',
      'src/lib/api-keys/',
      'src/lib/security/',
      'src/app/api/account/permissions/',
      'src/app/api/account/transfer-ownership/',
      'src/app/api/account/api-keys/',
      'src/app/api/account/invitations/',
      'src/app/api/account/members/',
      'src/app/api/invitations/',
    ],
  },
  {
    id: 'despliegue',
    casilla: 'Despliegue y automatización',
    aviso: 'cambia cómo se comprueba o se publica el CRM',
    rutas: [
      '.github/',
      'scripts/',
      'Dockerfile',
      '.dockerignore',
      'next.config.ts',
      'security/',
      '.gitleaks.toml',
      '.nvmrc',
    ],
  },
  {
    id: 'agente',
    casilla: 'Reglas del agente',
    aviso: 'cambia las reglas que sigue el asistente',
    rutas: ['.claude/', 'AGENTS.md', 'CLAUDE.md', '.mcp.json'],
  },
  {
    id: 'dependencias',
    casilla: 'Dependencias',
    aviso: 'añade o cambia piezas externas del proyecto',
    rutas: [
      'package.json',
      'pnpm-lock.yaml',
      'mcp-server/package.json',
      'mcp-server/package-lock.json',
    ],
  },
];

const normaliza = (ruta) =>
  String(ruta).trim().replaceAll('\\', '/').replace(/^\.\//, '');

const coincide = (archivo, ruta) =>
  ruta.endsWith('/') ? archivo.startsWith(ruta) : archivo === ruta;

/** Categorías que tocan estos archivos, cada una con los suyos, en el orden de la lista. */
export function categoriasTocadas(archivos) {
  const limpios = archivos.map(normaliza).filter(Boolean);
  return CATEGORIAS.map((categoria) => ({
    ...categoria,
    archivos: limpios.filter((archivo) =>
      categoria.rutas.some((ruta) => coincide(archivo, ruta))
    ),
  })).filter((categoria) => categoria.archivos.length > 0);
}

const literal = (texto) => texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Identificadores de las categorías cuya casilla está marcada en la descripción. */
export function casillasMarcadas(cuerpo) {
  const texto = cuerpo ?? '';
  return new Set(
    CATEGORIAS.filter((categoria) =>
      new RegExp(
        `^\\s*[-*]\\s*\\[[xX]\\]\\s*\\*\\*${literal(categoria.casilla)}\\*\\*`,
        'm'
      ).test(texto)
    ).map((categoria) => categoria.id)
  );
}

/** Qué toca el PR y qué categorías faltan por declarar. Dependabot no rellena la plantilla. */
export function evaluar({ archivos, cuerpo, autor }) {
  const tocadas = categoriasTocadas(archivos);
  if (autor === 'dependabot[bot]')
    return { tocadas, sinDeclarar: [], exento: true };
  const marcadas = casillasMarcadas(cuerpo);
  return {
    tocadas,
    sinDeclarar: tocadas.filter((categoria) => !marcadas.has(categoria.id)),
    exento: false,
  };
}

function resumen({ tocadas, sinDeclarar, exento }) {
  if (tocadas.length === 0)
    return '### Rutas sensibles\n\nEste PR no toca ninguna.\n';
  const filas = tocadas.map((categoria) => {
    const falta = sinDeclarar.some((otra) => otra.id === categoria.id);
    const estado = exento ? 'exento' : falta ? '**falta marcar**' : 'declarada';
    const lista = categoria.archivos.map((a) => `\`${a}\``).join('<br>');
    return `| ${categoria.casilla} | ${estado} | ${lista} |`;
  });
  return [
    '### Rutas sensibles',
    '',
    '| Categoría | Casilla | Archivos |',
    '|---|---|---|',
    ...filas,
    '',
  ].join('\n');
}

function main() {
  const lista = process.argv[2];
  if (!lista) {
    console.error(
      'Uso: node scripts/ci/rutas-sensibles.mjs <archivo de rutas>'
    );
    process.exit(2);
  }
  const resultado = evaluar({
    archivos: readFileSync(lista, 'utf8').split('\n'),
    cuerpo: process.env.CUERPO_PR ?? '',
    autor: process.env.AUTOR_PR ?? '',
  });
  const texto = resumen(resultado);
  console.log(texto);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, texto);
  for (const categoria of resultado.tocadas)
    console.log(
      `::notice title=Ruta sensible::${categoria.casilla}: ${categoria.archivos.length} archivo(s)`
    );
  if (resultado.sinDeclarar.length > 0) {
    const nombres = resultado.sinDeclarar
      .map((c) => `«${c.casilla}»`)
      .join(', ');
    console.error(
      `::error title=Falta declarar::Este PR toca ${nombres}. Marca esas casillas en «Qué toca este cambio» de la descripción del PR.`
    );
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
