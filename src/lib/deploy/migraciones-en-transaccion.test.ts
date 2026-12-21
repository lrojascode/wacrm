// ============================================================
// Plan 18 — en CI, cada migración desde la 070 se aplica en su propia
// transacción, como cuando se pega en el SQL Editor de producción.
//
// La CLI de Supabase aplica cada archivo sin abrir transacción. Las
// migraciones de la 070 en adelante se escriben para el editor, que sí
// la abre: sin ella, un `LOCK TABLE` de primer nivel no se admite y un
// `SET LOCAL` no tiene efecto. Lo que se comprueba aquí es la regla que
// decide qué archivo se envuelve y cómo queda.
// ============================================================

import { describe, expect, test } from 'vitest';

import { envolver } from '../../../scripts/ci/migraciones-en-transaccion.mjs';

const MARCA = '-- ci: envuelta en una transacción, como en el SQL Editor';

const SIN_BEGIN = [
  '-- 073_x',
  "SET LOCAL lock_timeout = '5s';",
  'LOCK TABLE public.contacts IN SHARE ROW EXCLUSIVE MODE;',
  'CREATE OR REPLACE FUNCTION public.f() RETURNS void LANGUAGE plpgsql AS $$',
  'BEGIN',
  '  PERFORM 1;',
  'END;',
  '$$;',
  '',
].join('\n');

const CON_BEGIN = [
  '-- 089_x',
  'BEGIN;',
  'LOCK TABLE public.calls IN SHARE ROW EXCLUSIVE MODE;',
  'COMMIT;',
  '',
].join('\n');

describe('envolver: migraciones en una transacción', () => {
  test('una migración desde la 070 sin BEGIN propio queda entre BEGIN y COMMIT', () => {
    const salida = envolver('073_x.sql', SIN_BEGIN);
    const lineas = salida.split('\n');
    expect(lineas[0]).toBe('BEGIN;');
    expect(lineas[1]).toBe(MARCA);
    expect(salida).toContain(SIN_BEGIN);
    expect(salida.trimEnd().split('\n').at(-1)).toBe('COMMIT;');
  });

  test('una migración con BEGIN y COMMIT propios no cambia', () => {
    expect(envolver('089_x.sql', CON_BEGIN)).toBe(CON_BEGIN);
  });

  test('una migración anterior a la 070 no cambia', () => {
    const texto = "ALTER TYPE public.x ADD VALUE IF NOT EXISTS 'y';\n";
    expect(envolver('060_x.sql', texto)).toBe(texto);
  });

  test('aplicarla dos veces da lo mismo que una', () => {
    const una = envolver('073_x.sql', SIN_BEGIN);
    expect(envolver('073_x.sql', una)).toBe(una);
  });

  test('un COMMIT sin BEGIN desde la 070 se rechaza y nombra el archivo', () => {
    const texto = 'CREATE TABLE public.t (id int);\nCOMMIT;\n';
    expect(() => envolver('091_x.sql', texto)).toThrow(/091_x\.sql/);
  });

  test('un nombre sin número NNN_ se rechaza', () => {
    expect(() => envolver('tenant.sql', SIN_BEGIN)).toThrow(/tenant\.sql/);
  });

  test('el COMMIT queda en su propia línea aunque falte el salto final o acabe en comentario', () => {
    for (const texto of [
      'SELECT 1;',
      'SELECT 1;\n-- fin',
      'SELECT 1; -- fin',
    ]) {
      const salida = envolver('080_x.sql', texto);
      expect(salida.trimEnd().split('\n').at(-1)).toBe('COMMIT;');
      expect(salida).toContain(texto);
    }
  });
});
