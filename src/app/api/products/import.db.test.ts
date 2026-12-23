import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import {
  admin,
  createCompany,
  dropCompany,
  must,
  type Company,
} from '@/test/db/harness';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

import { POST } from './import/route';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => session.client,
}));

let a: Company;
let b: Company;
const run = (body: unknown) =>
  POST(
    new Request('http://localhost/api/products/import', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );
const row = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  unit_price: '10.00',
  currency: 'USD',
  ...extra,
});
const list = (company: Company) =>
  must(
    admin
      .from('products')
      .select('*')
      .eq('account_id', company.accountId)
      .order('name')
  );

beforeAll(async () => {
  a = await createCompany('imp-a');
  b = await createCompany('imp-b');
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(async () => {
  __resetRateLimitForTests();
  await admin
    .from('products')
    .delete()
    .in('account_id', [a.accountId, b.accountId]);
  session.client = a.members.admin.client;
});

test('crea los nuevos y omite los que existen', async () => {
  await run({ mode: 'skip', rows: [row('Polo', { sku: 'P1' })] });
  const res = await run({
    mode: 'skip',
    rows: [row('Polo otro nombre', { sku: 'p1' }), row('Gorra')],
  });
  expect(await res.json()).toEqual({
    created: 1,
    updated: 0,
    skipped: 1,
    failed: [],
  });
  expect(await list(a)).toHaveLength(2);
});

test('actualiza por código', async () => {
  await run({ mode: 'skip', rows: [row('Polo', { sku: 'P1' })] });
  const [before] = await list(a);
  await admin
    .from('products')
    .update({ is_active: false, image_url: 'x' })
    .eq('id', before.id);
  const res = await run({
    mode: 'update',
    rows: [row('Polo nuevo', { sku: 'P1', unit_price: '20.00' })],
  });
  expect((await res.json()).updated).toBe(1);
  const [after] = await list(a);
  expect(after.name).toBe('Polo nuevo');
  expect(Number(after.unit_price)).toBe(20);
  expect(after.is_active).toBe(false);
  expect(after.image_url).toBe('x');
});

test('una fila inválida no detiene a las demás', async () => {
  const res = await run({
    mode: 'skip',
    rows: [row('Bueno'), { name: '', unit_price: '1' }, row('Otro')],
  });
  const body = await res.json();
  expect(body.created).toBe(2);
  expect(body.failed).toEqual([{ index: 1, code: 'product_invalid_name' }]);
});

test('la misma clave dos veces en el archivo cuenta una', async () => {
  const res = await run({ mode: 'skip', rows: [row('Polo'), row('POLO')] });
  expect(await res.json()).toMatchObject({ created: 1, skipped: 1 });
});

test('más de 200 filas → 400 import_invalid', async () => {
  const res = await run({
    mode: 'skip',
    rows: Array.from({ length: 201 }, (_, i) => row(`P${i}`)),
  });
  expect(res.status).toBe(400);
  expect((await res.json()).code).toBe('import_invalid');
});

test('no pasa de 2000', async () => {
  await must(
    admin
      .from('products')
      .insert(
        Array.from({ length: 1999 }, (_, i) => ({
          account_id: a.accountId,
          name: `Producto ${i}`,
          unit_price: 1,
          currency: 'USD',
        }))
      )
      .select('id')
  );
  const res = await run({ mode: 'skip', rows: [row('Uno'), row('Dos')] });
  expect(res.status).toBe(409);
  expect((await res.json()).code).toBe('catalog_full');
  // La API devuelve como mucho 1000 filas: se cuentan en la base.
  const { count } = await admin
    .from('products')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', a.accountId);
  expect(count).toBe(1999);
});

test('no escribe en otra empresa', async () => {
  await must(
    admin
      .from('products')
      .insert({
        account_id: b.accountId,
        name: 'Polo',
        sku: 'P1',
        unit_price: 1,
        currency: 'USD',
      })
      .select('id')
  );
  await run({ mode: 'update', rows: [row('Polo cambiado', { sku: 'P1' })] });
  const [other] = await list(b);
  expect(other.name).toBe('Polo');
  expect(await list(a)).toHaveLength(1);
});
