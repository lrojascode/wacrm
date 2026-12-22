#!/usr/bin/env node
// ============================================================
// Aplica en la base de STAGING las migraciones nuevas de la rama `staging`.
// Lo ejecuta `.github/workflows/staging.yml`; en producción se siguen
// aplicando a mano (docs/deploy/README.md).
//
// Una migración está aplicada si su número figura en `schema_release`, que
// ella misma registra. Cada pendiente se aplica en su transacción, en orden, y
// la primera que falla detiene el resto.
//
// Solo trabaja contra staging: antes de nada comprueba que existe el usuario
// de demostración, que en producción no está.
// ============================================================

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { envolver } from './migraciones-en-transaccion.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CARPETA = 'supabase/migrations';

/** Staging se montó con todo lo anterior: solo se miran las posteriores. */
export const DESDE = 108;

/** Usuario que solo existe en staging (docs/operations/staging.md). */
const USUARIO_DEMO = 'dueno.demo@example.com';

const numero = (archivo) => /^(\d{3})_/.exec(archivo)?.[1];

/**
 * Archivos por aplicar, en orden.
 *
 * @param {string[]} archivos nombres de `supabase/migrations`
 * @param {Map<string, string>} registradas número → archivo que lo registró
 * @returns {string[]}
 */
export function pendientes(archivos, registradas) {
  const vistas = new Map();
  const faltan = [];
  for (const archivo of archivos.filter((f) => f.endsWith('.sql')).sort()) {
    const n = numero(archivo);
    if (!n) throw new Error(`${archivo}: el nombre no empieza por NNN_`);
    if (Number(n) < DESDE) continue;
    if (vistas.has(n))
      throw new Error(
        `${vistas.get(n)} y ${archivo} usan el mismo número: cambia uno.`
      );
    vistas.set(n, archivo);
    const registrada = registradas.get(n);
    if (registrada === undefined) {
      faltan.push(archivo);
      continue;
    }
    // Sin esto, otra migración con un número ya usado se daría por aplicada.
    if (
      registrada.startsWith(`${CARPETA}/`) &&
      registrada !== `${CARPETA}/${archivo}`
    )
      throw new Error(
        `${archivo}: staging ya aplicó ${registrada} con ese número. Usa el siguiente libre.`
      );
  }
  return faltan;
}

/**
 * SQL de una migración con su registro, en la misma transacción.
 *
 * @param {string} archivo
 * @param {string} texto
 */
export function conRegistro(archivo, texto) {
  if (!/^\d{3}_[\w-]+\.sql$/.test(archivo))
    throw new Error(`${archivo}: nombre de migración no válido.`);
  const registro = `INSERT INTO public.schema_release (version, bundle) VALUES ('${numero(archivo)}', '${CARPETA}/${archivo}') ON CONFLICT (version) DO NOTHING;`;
  return envolver(archivo, `${texto}\n${registro}\n`);
}

/**
 * Variables de libpq: la clave no aparece en la línea de órdenes.
 *
 * @param {string} direccion
 */
export function conexion(direccion) {
  let url;
  try {
    url = new URL(direccion);
  } catch {
    // Sin el texto: lleva la clave.
    throw new Error('STAGING_DB_URL no es una dirección postgresql:// válida.');
  }
  return {
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: url.pathname.slice(1) || 'postgres',
  };
}

/**
 * @param {string[]} argumentos
 * @param {string} [entrada]
 */
function psql(argumentos, entrada) {
  const r = spawnSync(
    'psql',
    ['-X', '-q', '-v', 'ON_ERROR_STOP=1', ...argumentos],
    {
      input: entrada,
      encoding: 'utf8',
      env: { ...process.env, ...conexion(process.env.STAGING_DB_URL ?? '') },
    }
  );
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(r.stderr.trim());
  return r.stdout.trim();
}

function main() {
  if (!process.env.STAGING_DB_URL)
    throw new Error('Falta el secreto STAGING_DB_URL del entorno `staging`.');
  const demo = psql([
    '-At',
    '-c',
    `SELECT EXISTS (SELECT 1 FROM auth.users WHERE email = '${USUARIO_DEMO}')`,
  ]);
  if (demo !== 't')
    throw new Error(
      'Esta base no es la de staging: no tiene el usuario de demostración. No se aplica nada.'
    );

  const filas = psql([
    '-At',
    '-F',
    '\t',
    '-c',
    'SELECT version, bundle FROM public.schema_release',
  ]);
  const registradas = new Map(
    filas
      .split('\n')
      .filter(Boolean)
      .map((fila) => /** @type {[string, string]} */ (fila.split('\t')))
  );
  const faltan = pendientes(readdirSync(join(ROOT, CARPETA)), registradas);
  if (faltan.length === 0)
    return console.log('Staging ya tiene todas las migraciones.');
  for (const archivo of faltan) {
    const texto = readFileSync(join(ROOT, CARPETA, archivo), 'utf8');
    psql(['-f', '-'], conRegistro(archivo, texto));
    console.log(`Aplicada en staging: ${archivo}`);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
