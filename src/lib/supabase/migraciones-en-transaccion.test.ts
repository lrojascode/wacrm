// ============================================================
// Plan 18 — Supabase local aplica cada migración desde la 070 en su propia
// transacción, como cuando se pega en el SQL Editor de producción.
//
// La CLI de Supabase aplica cada archivo sin abrir transacción. Las
// migraciones de la 070 en adelante se escriben para el editor, que sí la
// abre: sin ella, un `LOCK TABLE` de primer nivel no se admite y un
// `SET LOCAL` no tiene efecto. `scripts/db/supabase.mjs` las envuelve antes
// de llamar a la CLI y deja los archivos como estaban al terminar: una
// migración envuelta nunca debe llegar a un commit.
// ============================================================

import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import {
  desenvolver,
  envolver,
  MARCA,
} from '../../../scripts/db/migraciones-en-transaccion.mjs';
import { comprobar, ejecutar } from '../../../scripts/db/supabase.mjs';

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

const ANTERIOR = "ALTER TYPE public.x ADD VALUE IF NOT EXISTS 'y';\n";

const SIN_SALTO_FINAL = ['SELECT 1;', 'SELECT 1;\n-- fin', 'SELECT 1; -- fin'];

const ultimaLinea = (texto: string) => texto.trimEnd().split('\n').at(-1);

describe('envolver: migraciones en una transacción', () => {
  test('una migración desde la 070 sin BEGIN propio queda entre BEGIN y COMMIT', () => {
    expect(MARCA).toBe(
      '-- wacrm: envuelta en una transacción, como en el SQL Editor (scripts/db)'
    );
    const salida = envolver('073_x.sql', SIN_BEGIN);
    const lineas = salida.split('\n');
    expect(lineas[0]).toBe('BEGIN;');
    expect(lineas[1]).toBe(MARCA);
    expect(salida).toContain(SIN_BEGIN);
    expect(ultimaLinea(salida)).toBe('COMMIT;');
  });

  test('una migración con BEGIN y COMMIT propios no cambia', () => {
    expect(envolver('089_x.sql', CON_BEGIN)).toBe(CON_BEGIN);
  });

  test('una migración anterior a la 070 no cambia', () => {
    expect(envolver('060_x.sql', ANTERIOR)).toBe(ANTERIOR);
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
    for (const texto of SIN_SALTO_FINAL) {
      const salida = envolver('080_x.sql', texto);
      expect(ultimaLinea(salida)).toBe('COMMIT;');
      expect(salida).toContain(texto);
    }
  });

  test('desenvolver devuelve el original byte a byte', () => {
    const casos: Array<[string, string]> = [
      ['073_x.sql', SIN_BEGIN],
      ['089_x.sql', CON_BEGIN],
      ['060_x.sql', ANTERIOR],
      ...SIN_SALTO_FINAL.map((t): [string, string] => ['080_x.sql', t]),
    ];
    for (const [nombre, texto] of casos) {
      expect(desenvolver(envolver(nombre, texto))).toBe(texto);
    }
  });
});

describe('ejecutar: envuelve mientras corre la CLI y deja todo como estaba', () => {
  let dir: string;
  const originales: Record<string, string> = {
    '060_x.sql': ANTERIOR,
    '073_x.sql': SIN_BEGIN,
    '089_x.sql': CON_BEGIN,
    '106_x.sql': 'SELECT 1; -- fin',
  };
  const leer = () =>
    Object.fromEntries(
      readdirSync(dir).map((f) => [f, readFileSync(join(dir, f), 'utf8')])
    );

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'wacrm-migraciones-'));
    for (const [f, t] of Object.entries(originales)) {
      writeFileSync(join(dir, f), t);
    }
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('mientras corre la CLI, las de la 070 en adelante están envueltas', async () => {
    let durante: Record<string, string> = {};
    let argumentos: string[] = [];
    const codigo = await ejecutar({
      dir,
      args: ['start', '--exclude', 'studio'],
      lanzar: (args: string[]) => {
        argumentos = args;
        durante = leer();
        return 0;
      },
    });
    expect(codigo).toBe(0);
    expect(argumentos).toEqual(['start', '--exclude', 'studio']);
    expect(durante['060_x.sql']).toBe(ANTERIOR);
    expect(durante['089_x.sql']).toBe(CON_BEGIN);
    for (const f of ['073_x.sql', '106_x.sql']) {
      expect(durante[f].split('\n')[0]).toBe('BEGIN;');
      expect(durante[f]).toContain(MARCA);
      expect(ultimaLinea(durante[f])).toBe('COMMIT;');
    }
  });

  test('al terminar, todos son idénticos al original', async () => {
    await ejecutar({ dir, args: ['start'], lanzar: () => 0 });
    expect(leer()).toEqual(originales);
  });

  test('si la CLI falla, devuelve su código y deja los originales', async () => {
    expect(await ejecutar({ dir, args: ['start'], lanzar: () => 3 })).toBe(3);
    expect(leer()).toEqual(originales);
  });

  test('si la CLI lanza un error, también deja los originales', async () => {
    await expect(
      ejecutar({
        dir,
        args: ['start'],
        lanzar: () => {
          throw new Error('sin docker');
        },
      })
    ).rejects.toThrow('sin docker');
    expect(leer()).toEqual(originales);
  });

  test('un archivo que llega envuelto por un cierre brusco se restaura', async () => {
    writeFileSync(
      join(dir, '073_x.sql'),
      envolver('073_x.sql', originales['073_x.sql'])
    );
    let durante = '';
    await ejecutar({
      dir,
      args: ['start'],
      lanzar: () => {
        durante = readFileSync(join(dir, '073_x.sql'), 'utf8');
        return 0;
      },
    });
    expect(durante).toBe(envolver('073_x.sql', SIN_BEGIN));
    expect(leer()).toEqual(originales);
  });

  test('--comprobar falla con un archivo marcado y pasa sin ninguno', () => {
    expect(comprobar(dir)).toBe(0);
    writeFileSync(
      join(dir, '073_x.sql'),
      envolver('073_x.sql', originales['073_x.sql'])
    );
    expect(comprobar(dir)).toBe(1);
  });
});
