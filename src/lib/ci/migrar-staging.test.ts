// Staging aplica solo las migraciones que le faltan, una vez cada una y con su
// registro en la misma transacción (scripts/db/migrar-staging.mjs).
import { describe, expect, it } from 'vitest';

import {
  conexion,
  conRegistro,
  pendientes,
} from '../../../scripts/db/migrar-staging.mjs';

const ruta = (f: string) => `supabase/migrations/${f}`;

describe('pendientes', () => {
  it('devuelve en orden las que no están registradas', () => {
    expect(
      pendientes(
        ['110_c.sql', '108_a.sql', '109_b.sql', 'LEEME.md'],
        new Map([['108', ruta('108_a.sql')]])
      )
    ).toEqual(['109_b.sql', '110_c.sql']);
  });

  it('no toca las anteriores a la 108, con las que se montó staging', () => {
    expect(pendientes(['068_web_push.sql', '107_x.sql'], new Map())).toEqual(
      []
    );
  });

  it('acepta un número registrado desde un bundle', () => {
    expect(
      pendientes(['108_a.sql'], new Map([['108', 'docs/deploy/a.sql']]))
    ).toEqual([]);
  });

  it('rechaza otra migración con un número ya aplicado', () => {
    expect(() =>
      pendientes(['108_b.sql'], new Map([['108', ruta('108_a.sql')]]))
    ).toThrow(/108_b\.sql/);
  });

  it('rechaza dos archivos con el mismo número', () => {
    expect(() => pendientes(['108_a.sql', '108_b.sql'], new Map())).toThrow(
      /mismo número/
    );
  });
});

describe('conRegistro', () => {
  it('registra dentro de la transacción de la migración', () => {
    const sql = conRegistro('108_a.sql', 'SELECT 1; -- fin');
    expect(sql.startsWith('BEGIN;')).toBe(true);
    expect(sql.trimEnd().endsWith('COMMIT;')).toBe(true);
    expect(sql).toContain(`VALUES ('108', '${ruta('108_a.sql')}')`);
    expect(sql.indexOf('INSERT INTO')).toBeLessThan(sql.lastIndexOf('COMMIT;'));
  });

  it('respeta la transacción propia y registra después', () => {
    const sql = conRegistro('108_a.sql', 'BEGIN;\nSELECT 1;\nCOMMIT;\n');
    expect(sql.match(/^BEGIN;$/gm)).toHaveLength(1);
    expect(sql.indexOf('INSERT INTO')).toBeGreaterThan(sql.indexOf('COMMIT;'));
  });

  it('rechaza un nombre que no es de migración', () => {
    expect(() => conRegistro("108_a'.sql", '')).toThrow();
  });
});

describe('conexion', () => {
  it('separa la dirección y descifra la clave', () => {
    expect(
      conexion('postgresql://u.ref:a%40b@h.example:5432/postgres')
    ).toEqual({
      PGHOST: 'h.example',
      PGPORT: '5432',
      PGUSER: 'u.ref',
      PGPASSWORD: 'a@b',
      PGDATABASE: 'postgres',
    });
  });

  it('un valor no válido no se repite en el error', () => {
    expect(() => conexion('clave-suelta')).toThrow(/^(?!.*clave-suelta)/);
  });
});
