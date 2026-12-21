// ============================================================
// Plan 18 — CI aplica cada migración como producción.
//
// En producción, cada migración se pega en el SQL Editor de Supabase, que
// ejecuta el texto en una transacción. La CLI (`supabase start`) aplica cada
// archivo sin abrirla: un `LOCK TABLE` de primer nivel no se admite y un
// `SET LOCAL` no tiene efecto. Este script envuelve en `BEGIN;` … `COMMIT;`
// cada migración desde la 070 que no traiga su propio `BEGIN;`.
//
// Solo corre en CI (`CI=true`): reescribe la copia de trabajo del runner, que
// se tira al terminar. Nunca debe dejar migraciones modificadas en una copia
// de verdad. En local, el método sin Docker ya aplica cada archivo en una
// transacción.
// ============================================================

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Desde la 070 las migraciones se escriben para el editor y su cabecera pide
// una transacción (plan 18, D1). Las anteriores ya pasaban por la CLI tal cual,
// y la 060 (`ALTER TYPE … ADD VALUE`) no admite transacción.
export const DESDE = 70;

export const MARCA =
  '-- ci: envuelta en una transacción, como en el SQL Editor';

// En línea propia, para no confundirlos con el `BEGIN` de un cuerpo PL/pgSQL.
const BEGIN_PROPIO = /^\s*BEGIN;\s*$/im;
const COMMIT_PROPIO = /^\s*COMMIT;\s*$/im;

/**
 * Devuelve el texto de la migración envuelto en una transacción, o el mismo
 * texto si no toca cambiarlo.
 *
 * @param {string} nombre nombre del archivo, `NNN_algo.sql`
 * @param {string} texto contenido del archivo
 * @returns {string}
 */
export function envolver(nombre, texto) {
  const archivo = basename(nombre);
  const numero = /^(\d{3})_/.exec(archivo);
  if (!numero) {
    throw new Error(`${archivo}: el nombre no empieza por un número NNN_`);
  }
  if (Number(numero[1]) < DESDE) return texto;
  if (BEGIN_PROPIO.test(texto)) return texto;
  if (COMMIT_PROPIO.test(texto)) {
    throw new Error(
      `${archivo}: tiene COMMIT; sin BEGIN; propio; ciérralo con su BEGIN; o quita el COMMIT;`
    );
  }
  const fin = texto.endsWith('\n') ? '' : '\n';
  return `BEGIN;\n${MARCA}\n${texto}${fin}COMMIT;\n`;
}

function main() {
  if (process.env.CI !== 'true') {
    console.error(
      'Este script solo corre en CI (CI=true): reescribe supabase/migrations en la copia de trabajo.'
    );
    process.exit(1);
  }
  const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const carpeta = join(raiz, 'supabase/migrations');
  const archivos = readdirSync(carpeta)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  let envueltas = 0;
  for (const archivo of archivos) {
    const ruta = join(carpeta, archivo);
    const antes = readFileSync(ruta, 'utf8');
    const despues = envolver(archivo, antes);
    if (despues === antes) continue;
    writeFileSync(ruta, despues);
    envueltas += 1;
    console.log(`envuelta: ${archivo}`);
  }
  console.log(`${envueltas} migraciones envueltas en una transacción.`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
