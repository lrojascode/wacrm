// ============================================================
// `check-applied.sql`: la fila de la 073 mira las tablas de la 073.
//
// La 073 pone el trigger `enforce_same_account` en una lista fija de
// tablas. Las migraciones posteriores lo añaden a sus tablas nuevas
// (la 091, en `scheduled_messages`). La fila tiene que seguir diciendo
// APPLIED cuando eso ocurre, así que comprueba cada tabla de la 073 por
// su nombre en vez de contar todos los triggers con ese nombre.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const root = process.cwd();
const migration = readFileSync(
  join(root, 'supabase', 'migrations', '073_tenant_references.sql'),
  'utf8'
);
const check = readFileSync(
  join(root, 'docs', 'deploy', 'check-applied.sql'),
  'utf8'
);

/** Las tablas que recorre el bucle de la 073, en el orden de su lista. */
function tablesOf073(): string[] {
  const loop = migration.slice(
    migration.indexOf('FOR item IN SELECT * FROM (VALUES')
  );
  const list = loop.slice(0, loop.indexOf(') AS items(tablename'));
  return [...list.matchAll(/^\s*\('([a-z_]+)',/gm)].map((m) => m[1]);
}

/** El texto de la fila '073 tenant references', hasta el siguiente UNION ALL. */
function rowOf073(): string {
  const start = check.indexOf("'073 tenant references'");
  expect(start, 'check-applied.sql no tiene la fila de la 073').toBeGreaterThan(
    -1
  );
  return check.slice(start, check.indexOf('UNION ALL', start));
}

describe('check-applied.sql, fila 073', () => {
  it('la 073 sigue recorriendo doce tablas', () => {
    expect(tablesOf073()).toHaveLength(12);
  });

  it('comprueba el trigger en cada tabla de la 073 y solo en ellas', () => {
    const row = rowOf073();
    const array = row.match(/ARRAY\[([^\]]+)\]/);
    expect(
      array,
      'la fila debe nombrar las tablas en un ARRAY[...]'
    ).not.toBeNull();

    const named = [...array![1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect([...named].sort()).toEqual([...tablesOf073()].sort());
    expect(row).toContain(`count(*) = ${named.length}`);
  });

  it('no cuenta todos los triggers enforce_same_account de la base', () => {
    // Un total fijo deja de cuadrar en cuanto otra migración añade el
    // trigger a una tabla suya, y la fila pasa a MISSING sin que falte nada.
    expect(rowOf073()).not.toMatch(
      /count\(\*\)\s*=\s*\d+\s+FROM\s+pg_trigger\s+WHERE\s+NOT\s+tgisinternal\s+AND\s+tgname/i
    );
  });
});
