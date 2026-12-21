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

import { POST as ISSUE } from './[id]/issue/route';
import { POST as CREATE } from './route';
import { PUT as SAVE } from './[id]/route';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => session.client,
}));

const doubles = vi.hoisted(() => ({
  uploaded: [] as string[],
  removed: [] as string[],
  counter: 0,
  generate: async (_doc?: { format: string }): Promise<unknown> => ({
    bytes: Buffer.from('x'),
    format: 'image',
    contentType: 'image/png',
    extension: 'png',
    pages: 1,
  }),
  fail: false,
}));
vi.mock('@/lib/quotes/generate', () => {
  class QuoteRenderError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  }
  return {
    QuoteRenderError,
    generateQuoteFile: async (doc: { format: string }) => {
      if (doubles.fail) throw new QuoteRenderError('quote_render_failed');
      return doubles.generate(doc);
    },
  };
});
vi.mock('@/lib/quotes/storage', async (original) => ({
  ...(await original<typeof import('@/lib/quotes/storage')>()),
  uploadQuoteFile: async (accountId: string) => {
    const path = `account-${accountId}/${++doubles.counter}-quote-1-0000000000000000.png`;
    doubles.uploaded.push(path);
    return path;
  },
  removeQuoteFile: async (path: string) => void doubles.removed.push(path),
  loadLogo: async () => null,
  publicQuoteUrl: (path: string) =>
    `http://127.0.0.1:54321/storage/v1/object/public/chat-media/${path}`,
}));

let a: Company;
let b: Company;
const as = (company: Company, role: Role) => {
  session.client = company.members[role].client;
};
const req = (method: string, body?: unknown) =>
  new Request('http://localhost/api/quotes', {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const issue = (id: string) =>
  ISSUE(req('POST'), { params: Promise.resolve({ id }) });

const freeLine = (name: string) => ({
  product_id: null,
  name,
  quantity: '1',
  unit_price: '10.00',
});

/** Crea un borrador del dueño con una línea libre. */
async function draftQuote(
  company: Company,
  overrides: Record<string, unknown> = {}
) {
  const { contactId } = await createChat(company);
  as(company, 'owner');
  const res = await CREATE(
    req('POST', {
      contact_id: contactId,
      discount_type: 'none',
      discount_value: '0',
      lines: [freeLine('Polo básico M')],
      ...overrides,
    })
  );
  expect(res.status).toBe(201);
  return (await res.json()).quote as { id: string; revision: number };
}

const row = async (id: string) =>
  (await must(admin.from('quotes').select('*').eq('id', id)))[0] as Quote;

beforeAll(async () => {
  a = await createCompany('qi-a');
  b = await createCompany('qi-b');
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(async () => {
  __resetRateLimitForTests();
  doubles.uploaded = [];
  doubles.removed = [];
  doubles.fail = false;
  doubles.generate = async () => ({
    bytes: Buffer.from('x'),
    format: 'image',
    contentType: 'image/png',
    extension: 'png',
    pages: 1,
  });
  await admin
    .from('quotes')
    .delete()
    .in('account_id', [a.accountId, b.accountId]);
  await admin
    .from('quote_settings')
    .delete()
    .in('account_id', [a.accountId, b.accountId]);
  await admin
    .from('background_jobs')
    .delete()
    .in('account_id', [a.accountId, b.accountId]);
  await admin
    .from('accounts')
    .update({ timezone: 'America/Lima' })
    .eq('id', a.accountId);
});

test('numera, guarda el archivo y pasa a issued', async () => {
  const q = await draftQuote(a);
  const res = await issue(q.id);
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.quote.status).toBe('issued');
  expect(body.quote.number).toBeGreaterThan(0);
  expect(body.quote.file_path).toBe(doubles.uploaded[0]);
  expect(body.quote.file_format).toBe('image');
  expect(body.quote.file_pages).toBe(1);
  expect(body.file_url).toContain(doubles.uploaded[0]);
  expect(body.lines).toHaveLength(1);
  expect(body.replaced_chars).toBe(0);
});

test('guarda en doc_settings el nombre del perfil de quien la creó', async () => {
  await must(
    admin
      .from('profiles')
      .update({ full_name: 'Luisa Demo' })
      .eq('user_id', a.members.owner.userId)
      .select('id')
  );
  const q = await draftQuote(a);
  await issue(q.id);
  expect((await row(q.id)).doc_settings.seller_name).toBe('Luisa Demo');
});

test('la segunda vista previa conserva el número y cambia de archivo', async () => {
  const q = await draftQuote(a);
  const first = await (await issue(q.id)).json();
  const second = await (await issue(q.id)).json();
  expect(second.quote.number).toBe(first.quote.number);
  expect(second.quote.file_path).not.toBe(first.quote.file_path);
  const jobs = await must(
    admin
      .from('background_jobs')
      .select('kind, payload')
      .eq('account_id', a.accountId)
      .eq('kind', 'storage.delete')
  );
  expect(
    jobs.map((j: { payload: { paths: string[] } }) => j.payload.paths)
  ).toContainEqual([first.quote.file_path]);
});

test('sin líneas → 409 quote_empty y sin número', async () => {
  const q = await draftQuote(a, { lines: [] });
  const res = await issue(q.id);
  expect(res.status).toBe(409);
  expect((await res.json()).code).toBe('quote_empty');
  expect((await row(q.id)).number).toBeNull();
});

test('si la generación falla, queda en draft con su número y sin archivo', async () => {
  const q = await draftQuote(a);
  doubles.fail = true;
  const res = await issue(q.id);
  expect(res.status).toBe(500);
  expect((await res.json()).code).toBe('quote_render_failed');
  const saved = await row(q.id);
  expect(saved.status).toBe('draft');
  expect(saved.number).toBeGreaterThan(0);
  expect(saved.file_path).toBeNull();
  expect(doubles.uploaded).toEqual([]);
  doubles.fail = false;
  const retry = await (await issue(q.id)).json();
  expect(retry.quote.number).toBe(saved.number);
});

test('si alguien edita mientras se genera → 409 quote_changed y se retira lo subido', async () => {
  const { contactId } = await createChat(a);
  as(a, 'owner');
  const created = await (
    await CREATE(
      req('POST', {
        contact_id: contactId,
        discount_type: 'none',
        discount_value: '0',
        lines: [freeLine('Polo básico M')],
      })
    )
  ).json();
  const id = created.quote.id as string;
  doubles.generate = async () => {
    await SAVE(
      req('PUT', {
        discount_type: 'none',
        discount_value: '0',
        lines: [freeLine('Pantalón drill beige')],
      }),
      { params: Promise.resolve({ id }) }
    );
    return {
      bytes: Buffer.from('x'),
      format: 'image',
      contentType: 'image/png',
      extension: 'png',
      pages: 1,
    };
  };
  const res = await issue(id);
  expect(res.status).toBe(409);
  expect((await res.json()).code).toBe('quote_changed');
  expect(doubles.removed).toEqual(doubles.uploaded);
  expect(doubles.removed).toHaveLength(1);
  expect((await row(id)).file_path).toBeNull();
});

test('más de 10 en un minuto → 429', async () => {
  const q = await draftQuote(a);
  for (let i = 0; i < 10; i++) expect((await issue(q.id)).status).toBe(200);
  const res = await issue(q.id);
  expect(res.status).toBe(429);
  expect(res.headers.get('Retry-After')).not.toBeNull();
});

test('la de otra empresa → 404', async () => {
  const q = await draftQuote(b);
  as(a, 'owner');
  const res = await issue(q.id);
  expect(res.status).toBe(404);
  expect((await res.json()).code).toBe('quote_not_found');
  expect((await row(q.id)).number).toBeNull();
});

test('un id que no es UUID → 404', async () => {
  as(a, 'owner');
  expect((await issue('no-es-uuid')).status).toBe(404);
});

test('una enviada → 409 quote_locked', async () => {
  const q = await draftQuote(a);
  await issue(q.id);
  await must(
    admin
      .from('quotes')
      .update({ status: 'sent', sent_at: new Date().toISOString() })
      .eq('id', q.id)
      .select('id')
  );
  const res = await issue(q.id);
  expect(res.status).toBe(409);
  expect((await res.json()).code).toBe('quote_locked');
});

test('un viewer no genera', async () => {
  const q = await draftQuote(a);
  as(a, 'viewer');
  expect((await issue(q.id)).status).toBe(403);
});

test('en días vale hasta el último segundo del último día en la hora de la empresa', async () => {
  const q = await draftQuote(a, { validity_unit: 'days', validity_amount: 7 });
  await issue(q.id);
  const saved = await row(q.id);
  const local = saved.doc_settings.valid_until_local as string;
  expect(local).toMatch(/T23:59$/);
  const until = new Date(saved.valid_until ?? '');
  // 23:59:59 en Lima (UTC-5, sin horario de verano) = 04:59:59 UTC.
  expect(until.toISOString()).toMatch(/T04:59:59\.000Z$/);
  const issuedLocal = (saved.doc_settings.issued_local as string).slice(0, 10);
  const expectedDay = new Date(`${issuedLocal}T00:00:00Z`);
  expectedDay.setUTCDate(expectedDay.getUTCDate() + 7);
  expect(local.slice(0, 10)).toBe(expectedDay.toISOString().slice(0, 10));
});

test('en horas vale desde la emisión', async () => {
  const q = await draftQuote(a, {
    validity_unit: 'hours',
    validity_amount: 24,
  });
  await issue(q.id);
  const saved = await row(q.id);
  const diff =
    Date.parse(saved.valid_until ?? '') - Date.parse(saved.issued_at ?? '');
  expect(diff).toBe(24 * 3600 * 1000);
});

test('guarda seller_label, validity_unit, issued_local y valid_until_local', async () => {
  await must(
    admin
      .from('quote_settings')
      .upsert({ account_id: a.accountId, seller_label: 'Ejecutiva' })
      .select('account_id')
  );
  const q = await draftQuote(a, {
    validity_unit: 'hours',
    validity_amount: 48,
  });
  await issue(q.id);
  const settings = (await row(q.id)).doc_settings;
  expect(settings.seller_label).toBe('Ejecutiva');
  expect(settings.validity_unit).toBe('hours');
  expect(settings.issued_local).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  expect(settings.valid_until_local).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
});

test('cambiar la vigencia y volver a generar conserva el número y cambia valid_until', async () => {
  const { contactId } = await createChat(a);
  as(a, 'owner');
  const created = await (
    await CREATE(
      req('POST', {
        contact_id: contactId,
        discount_type: 'none',
        discount_value: '0',
        validity_unit: 'days',
        validity_amount: 7,
        lines: [freeLine('Polo básico M')],
      })
    )
  ).json();
  const id = created.quote.id as string;
  await issue(id);
  const before = await row(id);
  await SAVE(
    req('PUT', {
      discount_type: 'none',
      discount_value: '0',
      validity_unit: 'hours',
      validity_amount: 48,
      lines: [freeLine('Polo básico M')],
    }),
    { params: Promise.resolve({ id }) }
  );
  await issue(id);
  const after = await row(id);
  expect(after.number).toBe(before.number);
  expect(after.valid_until).not.toBe(before.valid_until);
  expect(after.doc_settings.validity_unit).toBe('hours');
});

/** Un generador de mentira que devuelve el formato que trae el documento. */
const followDocFormat = async (doc?: { format: string }) =>
  doc?.format === 'pdf'
    ? {
        bytes: Buffer.from('x'),
        format: 'pdf',
        contentType: 'application/pdf',
        extension: 'pdf',
        pages: 2,
      }
    : {
        bytes: Buffer.from('x'),
        format: 'image',
        contentType: 'image/png',
        extension: 'png',
        pages: 1,
      };

test('con formato PDF en Ajustes, el archivo es PDF', async () => {
  doubles.generate = followDocFormat;
  await must(
    admin
      .from('quote_settings')
      .upsert({ account_id: a.accountId, format: 'pdf' })
      .select('account_id')
  );
  const q = await draftQuote(a);
  const res = await issue(q.id);
  expect(res.status).toBe(200);
  expect((await res.json()).quote.file_format).toBe('pdf');
  expect((await row(q.id)).file_format).toBe('pdf');
});

test('con 16 líneas y formato imagen, sale PDF', async () => {
  doubles.generate = followDocFormat;
  await must(
    admin
      .from('quote_settings')
      .upsert({ account_id: a.accountId, format: 'image' })
      .select('account_id')
  );
  const q = await draftQuote(a, {
    lines: Array.from({ length: 16 }, (_, i) => freeLine(`Polo básico ${i}`)),
  });
  const res = await issue(q.id);
  expect(res.status).toBe(200);
  expect((await res.json()).quote.file_format).toBe('pdf');
  expect((await row(q.id)).file_format).toBe('pdf');
});
