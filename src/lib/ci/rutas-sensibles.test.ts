import { describe, expect, it } from 'vitest';

import {
  CATEGORIAS,
  casillasMarcadas,
  categoriasTocadas,
  evaluar,
} from '../../../scripts/ci/rutas-sensibles.mjs';

const ids = (archivos: string[]) =>
  categoriasTocadas(archivos).map((c) => c.id);

describe('categoriasTocadas', () => {
  it('una carpeta entera cuenta, con el archivo que la toca', () => {
    const tocadas = categoriasTocadas(['supabase/migrations/090_x.sql']);
    expect(tocadas).toHaveLength(1);
    expect(tocadas[0].id).toBe('base-de-datos');
    expect(tocadas[0].archivos).toEqual(['supabase/migrations/090_x.sql']);
  });

  it('un archivo exacto cuenta y su prueba no', () => {
    expect(ids(['src/proxy.ts'])).toEqual(['acceso']);
    expect(ids(['src/proxy.test.ts'])).toEqual([]);
  });

  it('no confunde prefijos parecidos', () => {
    expect(
      ids(['src/lib/authz/x.ts', 'package.json.bak', 'docs/deployar.md'])
    ).toEqual([]);
  });

  it('varias categorías a la vez, en el orden de la lista', () => {
    expect(
      ids(['package.json', '.github/workflows/ci.yml', 'src/app/page.tsx'])
    ).toEqual(['despliegue', 'dependencias']);
  });

  it('normaliza ./, barras invertidas y líneas vacías', () => {
    expect(ids(['./AGENTS.md', 'src\\lib\\auth\\roles.ts', '  '])).toEqual([
      'acceso',
      'agente',
    ]);
  });

  it('migraciones y carpetas nuevas de mensajes a clientes', () => {
    expect(ids(['supabase/migrations/105_quote_report.sql'])).toEqual([
      'base-de-datos',
    ]);
    for (const archivo of [
      'src/app/api/quotes/[id]/send/route.ts',
      'src/lib/scheduled-messages/x.ts',
      'src/app/api/scheduled-messages/route.ts',
      'src/lib/quotes/x.ts',
      'src/lib/conversions/x.ts',
      'src/app/api/conversions/route.ts',
      'src/app/api/deals/[id]/conversions/route.ts',
      'src/lib/business-hours/x.ts',
      'src/lib/webhooks/deliver.ts',
    ])
      expect(ids([archivo]), archivo).toEqual(['mensajes']);
  });

  it('otras rutas de deals no cuentan', () => {
    expect(ids(['src/app/api/deals/[id]/route.ts'])).toEqual([]);
  });

  it('rutas de acceso de la cuenta', () => {
    expect(ids(['src/app/api/account/permissions/route.ts'])).toEqual([
      'acceso',
    ]);
    expect(ids(['src/app/api/account/invitations/route.ts'])).toEqual([
      'acceso',
    ]);
    expect(ids(['src/app/api/invitations/[token]/claim/route.ts'])).toEqual([
      'acceso',
    ]);
    expect(ids(['src/app/api/account/brand/route.ts'])).toEqual([]);
  });
});

describe('casillasMarcadas', () => {
  it('reconoce la casilla marcada con saltos de línea de Windows', () => {
    const marcadas = casillasMarcadas(
      '- [x] **Base de datos**: algo\r\n- [ ] **Dependencias**'
    );
    expect([...marcadas]).toEqual(['base-de-datos']);
  });

  it('acepta X mayúscula y asterisco', () => {
    expect([...casillasMarcadas('* [X] **Dependencias**')]).toEqual([
      'dependencias',
    ]);
  });

  it('un texto suelto no cuenta', () => {
    expect(casillasMarcadas('Toca la **Base de datos**').size).toBe(0);
  });
});

describe('evaluar', () => {
  it('falta declarar una categoría tocada', () => {
    const r = evaluar({
      archivos: ['supabase/seed.sql'],
      cuerpo: '',
      autor: 'alguien',
    });
    expect(r.sinDeclarar.map((c) => c.id)).toEqual(['base-de-datos']);
  });

  it('declarada, no falta nada', () => {
    const r = evaluar({
      archivos: ['supabase/seed.sql'],
      cuerpo: '- [x] **Base de datos**',
      autor: 'alguien',
    });
    expect(r.sinDeclarar).toEqual([]);
  });

  it('Dependabot queda exento', () => {
    const r = evaluar({
      archivos: ['package.json'],
      cuerpo: '',
      autor: 'dependabot[bot]',
    });
    expect(r.sinDeclarar).toEqual([]);
    expect(r.exento).toBe(true);
  });

  it('sin rutas sensibles no hay nada que declarar', () => {
    const r = evaluar({
      archivos: ['src/app/page.tsx'],
      cuerpo: null,
      autor: 'x',
    });
    expect(r.tocadas).toEqual([]);
    expect(r.sinDeclarar).toEqual([]);
  });
});

describe('CATEGORIAS', () => {
  it('cada categoría tiene una casilla única y rutas que no se repiten', () => {
    const casillas = CATEGORIAS.map((c) => c.casilla);
    expect(casillas.every((c) => c.length > 0)).toBe(true);
    expect(new Set(casillas).size).toBe(casillas.length);
    const rutas = CATEGORIAS.flatMap((c) => c.rutas);
    expect(new Set(rutas).size).toBe(rutas.length);
  });
});
