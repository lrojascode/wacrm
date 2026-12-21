import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';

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

import { DELETE as UNACCEPT, POST as ACCEPT } from './[id]/accept/route';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => session.client,
}));

let a: Company;
let b: Company;
const as = (company: Company, role: Role) => {
  session.client = company.members[role].client;
};
const call = (handler: typeof ACCEPT, id: string) =>
  handler(
    new Request('http://localhost/api/quotes/accept', { method: 'POST' }),
    {
      params: Promise.resolve({ id }),
    }
  );

let counter = 0;
async function sentQuote(company: Company, total = 120) {
  const chat = await createChat(company);
  const quote = await must(
    admin
      .from('quotes')
      .insert({
        account_id: company.accountId,
        contact_id: chat.contactId,
        conversation_id: chat.conversationId,
        created_by: company.ownerId,
        currency: 'PEN',
        status: 'sent',
        number: ++counter,
        customer_name: 'Ana',
        subtotal: total,
        total,
        sent_at: new Date().toISOString(),
        file_path: `account-${company.accountId}/1-quote-1-0000000000000000.png`,
        file_format: 'image',
        valid_until: '2099-12-31T23:59:59Z',
      })
      .select('id')
      .single()
  );
  await must(
    admin
      .from('quote_lines')
      .insert({
        account_id: company.accountId,
        quote_id: quote.id,
        position: 0,
        name: 'Polo básico M',
        quantity: 2,
        unit_price: total / 2,
        line_total: total,
      })
      .select('id')
      .single()
  );
  return { id: quote.id as string, ...chat };
}

beforeAll(async () => {
  a = await createCompany('qa-a');
  b = await createCompany('qa-b');
  const pipeline = await must(
    admin
      .from('pipelines')
      .insert({ account_id: a.accountId, user_id: a.ownerId, name: 'Ventas' })
      .select('id')
      .single()
  );
  await must(
    admin
      .from('pipeline_stages')
      .insert({ pipeline_id: pipeline.id, name: 'Nuevo', position: 0 })
      .select('id')
      .single()
  );
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(() => {
  __resetRateLimitForTests();
  as(a, 'agent');
});

test('sin pipeline.write → 403', async () => {
  const q = await sentQuote(a);
  as(a, 'viewer');
  expect((await call(ACCEPT, q.id)).status).toBe(403);
  const { data } = await admin
    .from('quotes')
    .select('status')
    .eq('id', q.id)
    .single();
  expect(data?.status).toBe('sent');
});

test('devuelve el negocio y la nota de productos', async () => {
  const q = await sentQuote(a, 120);
  const res = await call(ACCEPT, q.id);
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.quote.status).toBe('accepted');
  expect(body.deal.deal).toBe('created');
  expect(Number(body.deal.deal_value)).toBe(120);
  expect(body.products_note).toBe('2 × Polo básico M');
});

test('una no enviada → 409 quote_not_sent', async () => {
  const q = await sentQuote(a);
  await admin.from('quotes').update({ status: 'issued' }).eq('id', q.id);
  const res = await call(ACCEPT, q.id);
  expect(res.status).toBe(409);
  expect((await res.json()).code).toBe('quote_not_sent');
});

test('la de otra empresa → 404', async () => {
  const q = await sentQuote(b);
  const res = await call(ACCEPT, q.id);
  expect(res.status).toBe(404);
  expect((await res.json()).code).toBe('quote_not_found');
});

test('DELETE deshace', async () => {
  const q = await sentQuote(a, 90);
  await call(ACCEPT, q.id);
  const res = await call(UNACCEPT, q.id);
  expect(res.status).toBe(200);
  expect((await res.json()).quote.status).toBe('sent');
});

test('DELETE de una no aceptada → 409 quote_not_accepted', async () => {
  const q = await sentQuote(a);
  const res = await call(UNACCEPT, q.id);
  expect(res.status).toBe(409);
  expect((await res.json()).code).toBe('quote_not_accepted');
});
