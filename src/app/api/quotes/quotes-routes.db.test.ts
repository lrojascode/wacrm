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
import { DEFAULT_QUOTE_SETTINGS } from '@/lib/quotes/types';

import { DELETE, PUT } from './[id]/route';
import { POST } from './route';
import { PUT as PUT_SETTINGS } from './settings/route';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => session.client,
}));

let a: Company;
let b: Company;
const as = (company: Company, role: Role) => {
  session.client = company.members[role].client;
};
const json = (method: string, body: unknown) =>
  new Request('http://localhost/api/quotes', {
    method,
    body: JSON.stringify(body),
  });
const post = (body: unknown) => POST(json('POST', body));
const put = (id: string, body: unknown) =>
  PUT(json('PUT', body), { params: Promise.resolve({ id }) });
const remove = (id: string) =>
  DELETE(json('DELETE', undefined), { params: Promise.resolve({ id }) });

const line = (name: string, quantity: string, unit_price: string) => ({
  product_id: null,
  name,
  quantity,
  unit_price,
});
const draft = (contact_id: string, lines: unknown[] = []) => ({
  contact_id,
  discount_type: 'none',
  discount_value: '0',
  lines,
});

beforeAll(async () => {
  a = await createCompany('qr-a');
  b = await createCompany('qr-b');
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(async () => {
  __resetRateLimitForTests();
  await admin
    .from('quotes')
    .delete()
    .in('account_id', [a.accountId, b.accountId]);
  await admin
    .from('quote_settings')
    .delete()
    .in('account_id', [a.accountId, b.accountId]);
  as(a, 'agent');
});

test('crear devuelve la cotización con sus líneas y totales', async () => {
  const { contactId } = await createChat(a);
  as(a, 'owner');
  const res = await post(
    draft(contactId, [
      line('Polo básico M', '2', '19.90'),
      line('Envío', '1', '5.00'),
    ])
  );
  expect(res.status).toBe(201);
  const { quote, lines } = await res.json();
  expect(quote.account_id).toBe(a.accountId);
  expect(quote.created_by).toBe(a.members.owner.userId);
  expect(quote.status).toBe('draft');
  expect(quote.number).toBeNull();
  expect(Number(quote.subtotal)).toBe(44.8);
  expect(Number(quote.total)).toBe(44.8);
  expect(lines).toHaveLength(2);
  expect(lines[0].position).toBe(0);
});

test('editar sustituye las líneas', async () => {
  const { contactId } = await createChat(a);
  as(a, 'owner');
  const created = await (
    await post(draft(contactId, [line('A', '1', '1.00')]))
  ).json();
  const res = await put(
    created.quote.id,
    draft(contactId, [line('B', '3', '2.00')])
  );
  expect(res.status).toBe(200);
  const { quote, lines } = await res.json();
  expect(lines.map((l: { name: string }) => l.name)).toEqual(['B']);
  expect(Number(quote.total)).toBe(6);
  expect(quote.revision).toBeGreaterThan(created.quote.revision);
});

test('borrar un borrador sin número', async () => {
  const { contactId } = await createChat(a);
  const created = await (await post(draft(contactId))).json();
  const res = await remove(created.quote.id);
  expect(res.status).toBe(200);
  const rows = await must(
    admin.from('quotes').select('id').eq('id', created.quote.id)
  );
  expect(rows).toEqual([]);
});

test('una cotización con número no se borra', async () => {
  const { contactId } = await createChat(a);
  as(a, 'owner');
  const created = await (
    await post(draft(contactId, [line('A', '1', '1.00')]))
  ).json();
  await admin.rpc('prepare_quote', {
    p_account: a.accountId,
    p_quote: created.quote.id,
    p_locale: 'es',
  });
  const res = await remove(created.quote.id);
  expect(res.status).toBe(409);
  expect((await res.json()).code).toBe('quote_locked');
  expect(
    await must(admin.from('quotes').select('id').eq('id', created.quote.id))
  ).toHaveLength(1);
});

test('borrar una que no existe → 404', async () => {
  expect((await remove(crypto.randomUUID())).status).toBe(404);
  expect((await remove('no-es-uuid')).status).toBe(404);
});

test('un viewer no crea', async () => {
  const { contactId } = await createChat(a);
  as(a, 'viewer');
  expect((await post(draft(contactId))).status).toBe(403);
});

test('sin conversations.write no crea', async () => {
  const { contactId } = await createChat(a);
  await must(
    admin
      .from('workspace_role_permissions')
      .upsert({
        account_id: a.accountId,
        role: 'agent',
        permission: 'conversations.write',
        allowed: false,
      })
      .select()
  );
  try {
    as(a, 'agent');
    expect((await post(draft(contactId))).status).toBe(403);
  } finally {
    await admin
      .from('workspace_role_permissions')
      .delete()
      .eq('account_id', a.accountId)
      .eq('role', 'agent')
      .eq('permission', 'conversations.write');
  }
});

test('el contacto de otra empresa → 404', async () => {
  const { contactId } = await createChat(b);
  const res = await post(draft(contactId));
  expect(res.status).toBe(404);
  expect((await res.json()).code).toBe('quote_contact_not_found');
});

test('un agente que cambia el precio recibe 403 quote_price_locked', async () => {
  const { contactId } = await createChat(a);
  const res = await post(draft(contactId, [line('Envío', '1', '5.00')]));
  expect(res.status).toBe(403);
  expect((await res.json()).code).toBe('quote_price_locked');
});

test('datos mal formados → 400 con el código', async () => {
  const { contactId } = await createChat(a);
  const res = await post({
    ...draft(contactId),
    lines: [{ ...line('A', '1', '1'), quantity: 1 }],
  });
  expect(res.status).toBe(400);
  expect((await res.json()).code).toBe('quote_invalid_quantity');
});

test('los ajustes solo los cambia un administrador', async () => {
  const put = (body: unknown) =>
    PUT_SETTINGS(
      new Request('http://localhost/api/quotes/settings', {
        method: 'PUT',
        body: JSON.stringify(body),
      })
    );
  as(a, 'agent');
  expect((await put(DEFAULT_QUOTE_SETTINGS)).status).toBe(403);
  as(a, 'admin');
  const res = await put({
    ...DEFAULT_QUOTE_SETTINGS,
    validity_unit: 'hours',
    validity_amount: 48,
    seller_label: 'Asesora',
  });
  expect(res.status).toBe(200);
  const row = await must(
    admin
      .from('quote_settings')
      .select('*')
      .eq('account_id', a.accountId)
      .single()
  );
  expect(row.validity_amount).toBe(48);
  expect(row.seller_label).toBe('Asesora');
  expect(row.updated_by).toBe(a.members.admin.userId);
  const bad = await put({ ...DEFAULT_QUOTE_SETTINGS, tax_mode: 'included' });
  expect(bad.status).toBe(400);
  expect(await bad.json()).toMatchObject({
    code: 'settings_invalid',
    field: 'tax_label',
  });
});
