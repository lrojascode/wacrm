#!/usr/bin/env node
// ============================================================
// Plan 18 — la CLI de Supabase, con cada migración desde la 070 en su
// transacción, como en producción.
//
//   node scripts/db/supabase.mjs start --exclude …   (pnpm supabase:start:test)
//   node scripts/db/supabase.mjs db reset            (pnpm db:reset)
//   node scripts/db/supabase.mjs --comprobar         (CI, job `check`)
//
// Envuelve las migraciones (scripts/db/migraciones-en-transaccion.mjs), llama
// a `supabase <args…>` y, pase lo que pase, deja cada archivo como estaba: en
// un `finally` y también ante SIGINT y SIGTERM. Si un cierre brusco dejó
// alguno envuelto, lo restaura antes de nada. `--comprobar` falla si alguno
// lleva la marca, para que nunca llegue a un commit.
// ============================================================

import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { constants } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  desenvolver,
  envolver,
  marcada,
} from './migraciones-en-transaccion.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const MIGRACIONES = join(ROOT, 'supabase/migrations');

/** @param {string} dir */
function listar(dir) {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
}

/**
 * Envuelve, lanza la CLI y restaura. Devuelve el código de la CLI.
 *
 * @param {{
 *   dir?: string,
 *   args: string[],
 *   lanzar: (args: string[]) => number | Promise<number>,
 * }} opciones
 * @returns {Promise<number>}
 */
export async function ejecutar({ dir = MIGRACIONES, args, lanzar }) {
  /** @type {Map<string, string>} */
  const originales = new Map();
  for (const archivo of listar(dir)) {
    const ruta = join(dir, archivo);
    const actual = readFileSync(ruta, 'utf8');
    const original = desenvolver(actual);
    originales.set(ruta, original);
    // Restos de un cierre brusco: se restauran antes de nada.
    if (original !== actual) writeFileSync(ruta, original);
  }

  const restaurar = () => {
    for (const [ruta, original] of originales) {
      if (readFileSync(ruta, 'utf8') !== original)
        writeFileSync(ruta, original);
    }
  };
  /** @param {NodeJS.Signals} senal */
  const alRecibir = (senal) => {
    restaurar();
    process.exit(128 + (constants.signals[senal] ?? 0));
  };
  process.once('SIGINT', alRecibir);
  process.once('SIGTERM', alRecibir);

  try {
    let envueltas = 0;
    for (const [ruta, original] of originales) {
      const nuevo = envolver(ruta, original);
      if (nuevo === original) continue;
      writeFileSync(ruta, nuevo);
      envueltas += 1;
    }
    console.log(
      `scripts/db: ${envueltas} migraciones envueltas en una transacción, como en producción; se restauran al terminar.`
    );
    return await lanzar(args);
  } finally {
    restaurar();
    process.removeListener('SIGINT', alRecibir);
    process.removeListener('SIGTERM', alRecibir);
  }
}

/**
 * 1 si alguna migración lleva la marca de envuelta; 0 si ninguna.
 *
 * @param {string} [dir]
 */
export function comprobar(dir = MIGRACIONES) {
  const marcadas = listar(dir).filter((f) =>
    marcada(readFileSync(join(dir, f), 'utf8'))
  );
  for (const f of marcadas) {
    console.error(
      `${f}: lleva la marca de scripts/db y no debe subirse. Restáuralo con \`git restore supabase/migrations/${f}\`.`
    );
  }
  return marcadas.length ? 1 : 0;
}

/** @param {string[]} args */
function lanzarCli(args) {
  return new Promise((resolver) => {
    const hijo = spawn('supabase', args, { cwd: ROOT, stdio: 'inherit' });
    hijo.on('error', (error) => {
      if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') {
        console.error(
          'No encuentro la CLI de Supabase. Instalala (https://supabase.com/docs/guides/cli) y vuelve a ejecutar.'
        );
      } else {
        console.error(error.message);
      }
      resolver(1);
    });
    hijo.on('exit', (codigo, senal) => {
      resolver(codigo ?? 128 + (senal ? (constants.signals[senal] ?? 0) : 0));
    });
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = process.argv.slice(2);
  if (args[0] === '--comprobar') {
    process.exit(comprobar());
  }
  process.exit(await ejecutar({ args, lanzar: lanzarCli }));
}
