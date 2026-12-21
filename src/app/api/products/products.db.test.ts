import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import {
  admin,
  createCompany,
  dropCompany,
  must,
  type Company,
  type Role,
} from '@/test/db/harness';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

import { PATCH, DELETE } from './[id]/route';
import { POST } from './route';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => session.client,
}));

let a: Company;
let b: Company;
const as = (company: Company, role: Role) => {
  session.client = company.members[role].client;
};
const post = (body: unknown) =>
  POST(
    new Request('http://localhost/api/products', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );
const patch = (id: string, body: unknown) =>
  PATCH(
    new Request(`http://localhost/api/products/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
    {
      params: Promise.resolve({ id }),
    }
  );
const remove = (id: string) =>
  DELETE(
    new Request(`http://localhost/api/products/${id}`, { method: 'DELETE' }),
    {
      params: Promise.resolve({ id }),
    }
  );
const seed = async (company: Company, fields: Record<string, unknown> = {}) =>
  (
    await must(
      admin
        .from('products')
        .insert({
          account_id: company.accountId,
          name: 'Polo básico M',
          unit_price: 10,
          currency: 'USD',
          ...fields,
        })
        .select('id')
        .single()
    )
  ).id as string;

beforeAll(async () => {
  a = await createCompany('prod-a');
  b = await createCompany('prod-b');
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
  as(a, 'admin');
});

test('un administrador crea un producto', async () => {
  const res = await post({
    name: 'Polo básico M',
    unit_price: '39.90',
    currency: 'PEN',
  });
  expect(res.status).toBe(201);
  const { product } = await res.json();
  const row = await must(
    admin.from('products').select('*').eq('id', product.id).single()
  );
  expect(row.account_id).toBe(a.accountId);
  expect(row.created_by).toBe(a.members.admin.userId);
  expect(Number(row.unit_price)).toBe(39.9);
});

test('un agente no puede', async () => {
  as(a, 'agent');
  expect((await post({ name: 'Polo', unit_price: '5' })).status).toBe(403);
});

test('precio con tres decimales → 400 product_invalid_price', async () => {
  const res = await post({
    name: 'Polo',
    unit_price: '5.123',
    currency: 'USD',
  });
  expect(res.status).toBe(400);
  expect((await res.json()).code).toBe('product_invalid_price');
});

test('moneda sin decimales con céntimos → 400', async () => {
  const res = await post({ name: 'Polo', unit_price: '5.50', currency: 'CLP' });
  expect(res.status).toBe(400);
  expect((await res.json()).code).toBe('product_invalid_price');
});

test('código repetido sin distinguir mayúsculas → 409 product_sku_taken', async () => {
  expect(
    (
      await post({
        name: 'Uno',
        sku: 'POL-M',
        unit_price: '5',
        currency: 'USD',
      })
    ).status
  ).toBe(201);
  const res = await post({
    name: 'Dos',
    sku: 'pol-m',
    unit_price: '5',
    currency: 'USD',
  });
  expect(res.status).toBe(409);
  expect((await res.json()).code).toBe('product_sku_taken');
});

test('una foto de otra empresa → 400 product_invalid_image', async () => {
  const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/chat-media/account-${b.accountId}/x.png`;
  const res = await post({
    name: 'Polo',
    unit_price: '5',
    currency: 'USD',
    image_url: url,
  });
  expect(res.status).toBe(400);
  expect((await res.json()).code).toBe('product_invalid_image');
});

test('editar y archivar', async () => {
  const id = await seed(a);
  expect(
    (await patch(id, { name: 'Polo nuevo', unit_price: '12.5' })).status
  ).toBe(200);
  expect((await patch(id, { is_active: false })).status).toBe(200);
  const row = await must(
    admin.from('products').select('*').eq('id', id).single()
  );
  expect(row.name).toBe('Polo nuevo');
  expect(Number(row.unit_price)).toBe(12.5);
  expect(row.is_active).toBe(false);
});

test('no toca un producto de otra empresa', async () => {
  const id = await seed(b);
  expect((await patch(id, { name: 'Robado' })).status).toBe(404);
  expect((await remove(id)).status).toBe(404);
  const row = await must(
    admin.from('products').select('name').eq('id', id).single()
  );
  expect(row.name).toBe('Polo básico M');
});

test('borrar un producto lo quita', async () => {
  const id = await seed(a);
  expect((await remove(id)).status).toBe(200);
  const rows = await must(admin.from('products').select('id').eq('id', id));
  expect(rows).toHaveLength(0);
});

test('todos leen, nadie escribe desde el navegador', async () => {
  const id = await seed(a);
  const viewer = a.members.viewer.client;
  expect(
    (await must(viewer.from('products').select('id').eq('id', id))).length
  ).toBe(1);

  const owner = a.members.owner.client;
  await owner.from('products').insert({
    account_id: a.accountId,
    name: 'Directo',
    unit_price: 1,
    currency: 'USD',
  });
  await owner.from('products').update({ name: 'Cambiado' }).eq('id', id);
  await owner.from('products').delete().eq('id', id);
  const rows = await must(
    admin.from('products').select('id, name').eq('account_id', a.accountId)
  );
  expect(rows).toEqual([{ id, name: 'Polo básico M' }]);

  const other = await must(
    b.members.owner.client.from('products').select('id').eq('id', id)
  );
  expect(other).toHaveLength(0);
});

test('el catálogo se llena', async () => {
  await must(
    admin
      .from('products')
      .insert(
        Array.from({ length: 2000 }, (_, i) => ({
          account_id: a.accountId,
          name: `Producto ${i}`,
          unit_price: 1,
          currency: 'USD',
        }))
      )
      .select('id')
  );
  const res = await post({ name: 'Uno más', unit_price: '5', currency: 'USD' });
  expect(res.status).toBe(409);
  expect((await res.json()).code).toBe('catalog_full');
});
