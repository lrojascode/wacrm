// ============================================================
// Plan 18 — cada migración desde la 070, en su propia transacción.
//
// En producción, cada migración se pega en el SQL Editor de Supabase, que
// ejecuta el texto en una transacción. La CLI (`supabase start`,
// `supabase db reset`) aplica cada archivo sin abrirla: un `LOCK TABLE` de
// primer nivel no se admite y un `SET LOCAL` no tiene efecto. Aquí está la
// regla que decide qué archivo se envuelve y cómo, y la inversa exacta.
// `scripts/db/supabase.mjs` la usa alrededor de la CLI.
//
// Lógica pura: sin disco, sin red, sin dependencias.
// ============================================================

// Desde la 070 las migraciones se escriben para el editor y su cabecera pide
// una transacción (plan 18, D1). Las anteriores ya pasaban por la CLI tal cual,
// y la 060 (`ALTER TYPE … ADD VALUE`) no admite transacción.
export const DESDE = 70;

export const MARCA =
  '-- wacrm: envuelta en una transacción, como en el SQL Editor (scripts/db)';

const INICIO = `BEGIN;\n${MARCA}\n`;
// Siempre un salto antes del COMMIT: queda en línea propia aunque el archivo
// acabe sin salto o en un comentario, y `desenvolver` sabe qué quitar.
const FINAL = '\nCOMMIT;\n';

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
  const archivo = nombre.split(/[\\/]/).at(-1) ?? nombre;
  const numero = /^(\d{3})_/.exec(archivo);
  if (!numero) {
    throw new Error(`${archivo}: el nombre no empieza por un número NNN_`);
  }
  if (Number(numero[1]) < DESDE) return texto;
  if (BEGIN_PROPIO.test(texto)) return texto;
  if (COMMIT_PROPIO.test(texto)) {
    throw new Error(
      `${archivo}: tiene COMMIT; sin BEGIN; propio; añade su BEGIN; o quita el COMMIT;`
    );
  }
  return `${INICIO}${texto}${FINAL}`;
}

/**
 * Inversa exacta de `envolver`: quita lo que añadió y deja el resto intacto.
 *
 * @param {string} texto
 * @returns {string}
 */
export function desenvolver(texto) {
  if (!texto.startsWith(INICIO) || !texto.endsWith(FINAL)) return texto;
  return texto.slice(INICIO.length, texto.length - FINAL.length);
}

/**
 * ¿Lleva la marca? Un archivo así no debe llegar a un commit.
 *
 * @param {string} texto
 */
export function marcada(texto) {
  return texto.includes(MARCA);
}
