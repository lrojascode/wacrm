import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Quote } from '@/lib/quotes/types';

import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  must,
  type Company,
  type Role,
} from '@/test/db/harness';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

import { POST as DUPLICATE } from './[id]/duplicate/route';
import { POST as VOID } from './[id]/void/route';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => session.client,
}));

let a: Company;
let b: Company;
const as = (company: Company, role: Role) => {
  session.client = company.members[role].client;
};
const call = (handler: typeof VOID, id: string, body: unknown = {}) =>
  handler(
    new Request('http://localhost/api/quotes', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );

async function product(
  company: Company,
  name: string,
  price: number,
  active = true
) {
  const [p] = await must(
    admin
      .from('products')
      .insert({
        account_id: company.accountId,
        name,
        unit_price: price,
        currency: 'PEN',
        is_active: active,
      })
      .select('id')
  );
  return p.id as string;
}

// El número no se repite en una empresa.
let lastNumber = 0;

/** Cotización numerada con una línea de catálogo (o libre). */
async function numbered(
  company: Company,
  opts: {
    status?: string;
    number?: number | null;
    productId?: string | null;
  } = {}
) {
  const chat = await createChat(company);
  const [q] = await must(
    admin
      .from('quotes')
      .insert({
        account_id: company.accountId,
        contact_id: chat.contactId,
        conversation_id: chat.conversationId,
        created_by: company.ownerId,
        currency: 'PEN',
        status: opts.status ?? 'sent',
        number: opts.number === undefined ? ++lastNumber : opts.number,
        customer_name: 'Ana',
        subtotal: 10,
        total: 10,
        file_path: `account-${company.accountId}/1-quote-1-0000000000000000.png`,
        file_format: 'image',
        valid_until: '2099-12-31T23:59:59Z',
      })
      .select('id')
  );
  await must(
    admin
      .from('quote_lines')
      .insert({
        account_id: company.accountId,
        quote_id: q.id,
        position: 0,
        product_id: opts.productId ?? null,
        name: 'Polo básico M',
        quantity: 1,
        unit_price: 10,
        line_total: 10,
      })
      .select('id')
  );
  return q.id as string;
}

const row = async (id: string) =>
  (await must(admin.from('quotes').select('*').eq('id', id)))[0] as Quote;

beforeAll(async () => {
  a = await createCompany('qv-a');
  b = await createCompany('qv-b');
  // La misma moneda que sus productos y cotizaciones.
  await must(
    admin
      .from('accounts')
      .update({ default_currency: 'PEN' })
      .in('id', [a.accountId, b.accountId])
      .select('id')
  );
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(() => {
  __resetRateLimitForTests();
  as(a, 'owner');
});

test('anular una enviada', async () => {
  const id = await numbered(a);
  const res = await call(VOID, id, { reason: 'Error de precio' });
  expect(res.status).toBe(200);
  expect((await res.json()).quote.status).toBe('voided');
  expect((await row(id)).void_reason).toBe('Error de precio');
});

test('anular dos veces no falla', async () => {
  const id = await numbered(a);
  expect((await call(VOID, id)).status).toBe(200);
  expect((await call(VOID, id)).status).toBe(200);
});

test('un borrador sin número no se anula', async () => {
  const id = await numbered(a, { status: 'draft', number: null });
  const res = await call(VOID, id);
  expect(res.status).toBe(409);
  expect((await res.json()).code).toBe('quote_not_numbered');
});

test('duplicar copia las líneas con el precio de hoy', async () => {
  const p = await product(a, 'Polo básico M', 10);
  const id = await numbered(a, { productId: p });
  await must(
    admin.from('products').update({ unit_price: 25 }).eq('id', p).select('id')
  );
  const res = await call(DUPLICATE, id);
  expect(res.status).toBe(201);
  const body = await res.json();
  expect(body.dropped_lines).toBe(0);
  expect(body.quote.status).toBe('draft');
  expect(body.quote.id).not.toBe(id);
  expect(Number(body.lines[0].unit_price)).toBe(25);
});

test('duplicar omite un producto archivado y lo dice', async () => {
  const p = await product(a, 'Polo archivado', 10);
  const id = await numbered(a, { productId: p });
  await must(
    admin.from('products').update({ is_active: false }).eq('id', p).select('id')
  );
  const res = await call(DUPLICATE, id);
  expect(res.status).toBe(201);
  const body = await res.json();
  expect(body.dropped_lines).toBe(1);
  expect(body.lines).toHaveLength(0);
});

test('duplicar la de otra empresa → 404', async () => {
  const id = await numbered(b);
  const res = await call(DUPLICATE, id);
  expect(res.status).toBe(404);
});
