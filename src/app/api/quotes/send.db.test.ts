import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Quote } from '@/lib/quotes/types';

import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  must,
  provider,
  type Company,
  type Role,
} from '@/test/db/harness';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

import { POST as SEND } from './[id]/send/route';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => session.client,
}));

const PUBLIC = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/chat-media/`;
vi.mock('@/lib/quotes/storage', async (original) => ({
  ...(await original<typeof import('@/lib/quotes/storage')>()),
  publicQuoteUrl: (path: string) => `${PUBLIC}${path}`,
}));

let a: Company;
let b: Company;
const as = (company: Company, role: Role) => {
  session.client = company.members[role].client;
};

const send = (id: string, body: Record<string, unknown>) =>
  SEND(
    new Request('http://localhost/api/quotes/send', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );
const key = () => crypto.randomUUID();

const HOUR = 3_600_000;

// El número no se repite en una empresa.
let lastNumber = 100;

/** Cotización emitida en un chat con mensaje reciente del cliente. */
async function issuedQuote(
  company: Company,
  opts: {
    format?: 'image' | 'pdf';
    status?: string;
    filePath?: string | null;
    customerAt?: number;
    number?: number;
  } = {}
) {
  const chat = await createChat(company);
  await must(
    admin
      .from('messages')
      .insert({
        conversation_id: chat.conversationId,
        sender_type: 'customer',
        content_type: 'text',
        content_text: 'Hola',
        created_at: new Date(
          Date.now() - (opts.customerAt ?? HOUR)
        ).toISOString(),
      })
      .select('id')
  );
  const format = opts.format ?? 'image';
  const path =
    opts.filePath === undefined
      ? `account-${company.accountId}/1-quote-1-0000000000000000.${format === 'pdf' ? 'pdf' : 'png'}`
      : opts.filePath;
  // Solo se envía un archivo que existe en Storage.
  if (path) {
    const { error } = await admin.storage
      .from('chat-media')
      .upload(path, Buffer.from('x'), {
        contentType: format === 'pdf' ? 'application/pdf' : 'image/png',
        upsert: true,
      });
    if (error) throw error;
  }
  const [quote] = await must(
    admin
      .from('quotes')
      .insert({
        account_id: company.accountId,
        contact_id: chat.contactId,
        conversation_id: chat.conversationId,
        created_by: company.ownerId,
        currency: 'PEN',
        status: opts.status ?? 'issued',
        customer_name: 'Ana María',
        number: opts.number ?? ++lastNumber,
        subtotal: 120,
        total: 120,
        file_path: path,
        file_format: path ? format : null,
        valid_until: '2099-12-31T23:59:59Z',
        doc_settings: { locale: 'es', business_name: 'Tienda Demo' },
      })
      .select('id')
  );
  return { id: quote.id as string, ...chat };
}

const row = async (id: string) =>
  (await must(admin.from('quotes').select('*').eq('id', id)))[0] as Quote;

beforeAll(async () => {
  a = await createCompany('qs-a');
  b = await createCompany('qs-b');
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(() => {
  provider.reset();
  __resetRateLimitForTests();
  as(a, 'owner');
});

test('una imagen sale como mensaje de imagen con su pie', async () => {
  const q = await issuedQuote(a);
  const res = await send(q.id, { caption: 'Hola Ana', idempotency_key: key() });
  expect(res.status).toBe(200);
  const [sent] = provider.sentTo(q.phone);
  expect(sent.type).toBe('image');
  expect(sent.image.link).toContain(
    `/storage/v1/object/sign/chat-media/${(await row(q.id)).file_path}?token=`
  );
  expect(sent.image.caption).toBe('Hola Ana');
});

test('un PDF sale como documento con nombre de archivo', async () => {
  const q = await issuedQuote(a, { format: 'pdf' });
  const res = await send(q.id, { caption: 'Mira', idempotency_key: key() });
  expect(res.status).toBe(200);
  const [sent] = provider.sentTo(q.phone);
  expect(sent.type).toBe('document');
  expect(sent.document.filename).toMatch(/\.pdf$/);
});

test('queda guardado en el chat', async () => {
  const q = await issuedQuote(a);
  const body = await (
    await send(q.id, { caption: 'Hola', idempotency_key: key() })
  ).json();
  const rows = await must(
    admin.from('messages').select('*').eq('id', body.message.id)
  );
  expect(rows[0]).toMatchObject({
    content_type: 'image',
    media_url: `${PUBLIC}${(await row(q.id)).file_path}`,
    sender_id: a.ownerId,
    status: 'sent',
  });
});

test('la cotización pasa a sent con fecha, autor y mensaje', async () => {
  const q = await issuedQuote(a);
  const body = await (
    await send(q.id, { caption: 'Hola', idempotency_key: key() })
  ).json();
  const quote = await row(q.id);
  expect(quote.status).toBe('sent');
  expect(quote.sent_at).not.toBeNull();
  expect(quote.sent_by).toBe(a.ownerId);
  expect(quote.last_message_id).toBe(body.message.id);
  expect(quote.send_count).toBe(1);
});

test('el negocio abierto toma el total de lo enviado', async () => {
  const q = await issuedQuote(a);
  const base = { account_id: a.accountId, user_id: a.ownerId };
  const pipeline = await must(
    admin
      .from('pipelines')
      .insert({ ...base, name: 'Ventas' })
      .select('id')
      .single()
  );
  const stage = await must(
    admin
      .from('pipeline_stages')
      .insert({ pipeline_id: pipeline.id, name: 'Nuevo', position: 0 })
      .select('id')
      .single()
  );
  const deal = await must(
    admin
      .from('deals')
      .insert({
        ...base,
        pipeline_id: pipeline.id,
        stage_id: stage.id,
        contact_id: q.contactId,
        title: 'Pedido',
        value: 0,
        currency: 'PEN',
      })
      .select('id')
      .single()
  );
  await send(q.id, { caption: 'Hola', idempotency_key: key() });
  const { value } = await must(
    admin.from('deals').select('value').eq('id', deal.id).single()
  );
  expect(Number(value)).toBe(120);
});

test('reenviar suma un envío y no cambia la fecha del primero', async () => {
  const q = await issuedQuote(a);
  await send(q.id, { caption: 'Uno', idempotency_key: key() });
  const first = await row(q.id);
  const res = await send(q.id, { caption: 'Dos', idempotency_key: key() });
  expect(res.status).toBe(200);
  const second = await row(q.id);
  expect(second.send_count).toBe(2);
  expect(second.sent_at).toBe(first.sent_at);
});

test('sin mensaje, el pie es el título y el número', async () => {
  const q = await issuedQuote(a, { number: 42 });
  await send(q.id, { caption: '', idempotency_key: key() });
  expect(provider.sentTo(q.phone)[0].image.caption).toBe('Cotización 0042');
});

test('la misma clave no envía dos veces', async () => {
  const q = await issuedQuote(a);
  const k = key();
  const first = await send(q.id, { caption: 'Hola', idempotency_key: k });
  const second = await send(q.id, { caption: 'Hola', idempotency_key: k });
  expect(second.status).toBe(first.status);
  expect(await second.json()).toEqual(await first.json());
  expect(provider.sentTo(q.phone)).toHaveLength(1);
  expect((await row(q.id)).send_count).toBe(1);
});

test('ventana cerrada → 409 quote_window_closed y nada sale', async () => {
  const q = await issuedQuote(a, { customerAt: 25 * HOUR });
  const res = await send(q.id, { caption: 'Hola', idempotency_key: key() });
  expect(res.status).toBe(409);
  expect((await res.json()).code).toBe('quote_window_closed');
  expect(provider.calls).toEqual([]);
});

test('si Meta rechaza → 502 meta_error y la cotización sigue issued', async () => {
  const q = await issuedQuote(a);
  const before = await row(q.id);
  provider.meta = () =>
    Response.json(
      { error: { message: 'Bad request', code: 100 } },
      { status: 400 }
    );
  const res = await send(q.id, { caption: 'Hola', idempotency_key: key() });
  expect(res.status).toBe(502);
  expect((await res.json()).code).toBe('meta_error');
  const after = await row(q.id);
  expect(after.status).toBe('issued');
  expect(after.number).toBe(before.number);
  expect(after.file_path).toBe(before.file_path);
  expect(after.send_count).toBe(0);
});

test('una anulada no se envía', async () => {
  const q = await issuedQuote(a, { status: 'voided' });
  const res = await send(q.id, { caption: 'Hola', idempotency_key: key() });
  expect(res.status).toBe(409);
  expect((await res.json()).code).toBe('quote_not_sendable');
  expect(provider.calls).toEqual([]);
});

test('sin archivo → 409 quote_file_missing', async () => {
  const q = await issuedQuote(a, { status: 'sent', filePath: null });
  const res = await send(q.id, { caption: 'Hola', idempotency_key: key() });
  expect(res.status).toBe(409);
  expect((await res.json()).code).toBe('quote_file_missing');
});

test('la de otra empresa → 404', async () => {
  const q = await issuedQuote(b);
  const res = await send(q.id, { caption: 'Hola', idempotency_key: key() });
  expect(res.status).toBe(404);
  expect(provider.calls).toEqual([]);
});

test('un viewer → 403', async () => {
  const q = await issuedQuote(a);
  as(a, 'viewer');
  const res = await send(q.id, { caption: 'Hola', idempotency_key: key() });
  expect(res.status).toBe(403);
  expect(provider.calls).toEqual([]);
});

test('un pie de más de 1024 caracteres → 400 quote_invalid', async () => {
  const q = await issuedQuote(a);
  const res = await send(q.id, {
    caption: 'x'.repeat(1025),
    idempotency_key: key(),
  });
  expect(res.status).toBe(400);
  expect((await res.json()).code).toBe('quote_invalid');
});
