// Migración 104: aceptar una cotización crea o actualiza el negocio abierto del
// contacto y deshacer lo devuelve. Un negocio cerrado nunca cambia.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  must,
  type Company,
} from '@/test/db/harness';

let a: Company;
let b: Company;
let sinEmbudos: Company;
let pipelineId: string;
let olderPipelineId: string;
let firstStageId: string;
let counter = 0;

async function newPipeline(
  company: Company,
  name: string,
  createdAt?: string
): Promise<{ id: string; stage: string }> {
  const pipeline = await must(
    admin
      .from('pipelines')
      .insert({
        account_id: company.accountId,
        user_id: company.ownerId,
        name,
        ...(createdAt ? { created_at: createdAt } : {}),
      })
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
  return { id: pipeline.id as string, stage: stage.id as string };
}

async function newDeal(
  company: Company,
  contactId: string,
  extra: Record<string, unknown> = {}
) {
  return must(
    admin
      .from('deals')
      .insert({
        account_id: company.accountId,
        user_id: company.ownerId,
        pipeline_id: pipelineId,
        stage_id: firstStageId,
        contact_id: contactId,
        title: 'Negocio de prueba',
        value: 0,
        currency: 'PEN',
        ...extra,
      })
      .select()
      .single()
  );
}

/** Cotización enviada del contacto, con una línea. */
async function sentQuote(
  company: Company,
  chat: { contactId: string; conversationId: string },
  opts: {
    total?: number;
    currency?: string;
    status?: string;
    lines?: Array<{ name: string; quantity: number }>;
  } = {}
) {
  const total = opts.total ?? 100;
  const n = ++counter;
  const quote = await must(
    admin
      .from('quotes')
      .insert({
        account_id: company.accountId,
        contact_id: chat.contactId,
        conversation_id: chat.conversationId,
        created_by: company.ownerId,
        number: n,
        currency: opts.currency ?? 'PEN',
        status: opts.status ?? 'sent',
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
  const lines = opts.lines ?? [{ name: 'Polo básico M', quantity: 1 }];
  for (const [position, line] of lines.entries()) {
    await must(
      admin
        .from('quote_lines')
        .insert({
          account_id: company.accountId,
          quote_id: quote.id,
          position,
          name: line.name,
          quantity: line.quantity,
          unit_price: total,
          line_total: total,
        })
        .select('id')
        .single()
    );
  }
  return quote.id as string;
}

const accept = (company: Company, quote: string, user = company.ownerId) =>
  admin.rpc('accept_quote', {
    p_account: company.accountId,
    p_quote: quote,
    p_user: user,
  });
const unaccept = (company: Company, quote: string, user = company.ownerId) =>
  admin.rpc('unaccept_quote', {
    p_account: company.accountId,
    p_quote: quote,
    p_user: user,
  });
const deal = async (id: string) =>
  must(admin.from('deals').select('*').eq('id', id).single());
const quoteRow = async (id: string) =>
  must(admin.from('quotes').select('*').eq('id', id).single());
const openDeals = async (company: Company, contactId: string) =>
  must(
    admin
      .from('deals')
      .select('*')
      .eq('account_id', company.accountId)
      .eq('contact_id', contactId)
      .eq('status', 'open')
  );

beforeAll(async () => {
  a = await createCompany('qd-a');
  b = await createCompany('qd-b');
  sinEmbudos = await createCompany('qd-sin');
  // El embudo más antiguo es donde nacen los negocios de una cotización.
  const older = await newPipeline(a, 'Antiguo', '2020-01-01T00:00:00Z');
  olderPipelineId = older.id;
  const newer = await newPipeline(a, 'Reciente');
  pipelineId = newer.id;
  firstStageId = newer.stage;
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
  await dropCompany(sinEmbudos);
});

describe('aceptar', () => {
  test('sin negocio abierto crea uno con el monto y el vendedor', async () => {
    const chat = await createChat(a);
    const id = await sentQuote(a, chat, { total: 120 });
    const { data, error } = await accept(a, id, a.members.agent.userId);
    expect(error).toBeNull();
    expect(data.deal).toBe('created');
    expect(Number(data.deal_value)).toBe(120);

    const created = await deal(data.deal_id);
    expect(created.status).toBe('open');
    expect(Number(created.value)).toBe(120);
    expect(created.currency).toBe('PEN');
    expect(created.pipeline_id).toBe(olderPipelineId);
    expect(created.title).toMatch(/^Ana · \d{4}-\d{2}-\d{2}$/);
    const profile = await must(
      admin
        .from('profiles')
        .select('id')
        .eq('user_id', a.members.agent.userId)
        .eq('account_id', a.accountId)
        .single()
    );
    expect(created.assigned_to).toBe(profile.id);

    const q = await quoteRow(id);
    expect(q.status).toBe('accepted');
    expect(q.deal_id).toBe(created.id);
    expect(q.deal_created).toBe(true);
    expect(q.accepted_by).toBe(a.members.agent.userId);
  });

  test('con negocio abierto, le pone el monto', async () => {
    const chat = await createChat(a);
    const open = await newDeal(a, chat.contactId, { value: 0 });
    const id = await sentQuote(a, chat, { total: 80 });
    const { data } = await accept(a, id);
    expect(data.deal).toBe('updated');
    expect(data.deal_id).toBe(open.id);
    expect(Number((await deal(open.id)).value)).toBe(80);
    expect((await quoteRow(id)).deal_created).toBe(false);
    expect(await openDeals(a, chat.contactId)).toHaveLength(1);
  });

  test('guarda el monto anterior y deshacer lo devuelve', async () => {
    const chat = await createChat(a);
    const open = await newDeal(a, chat.contactId, { value: 50 });
    const id = await sentQuote(a, chat, { total: 120 });
    await accept(a, id);
    expect(Number((await deal(open.id)).value)).toBe(120);
    expect(Number((await quoteRow(id)).deal_previous_value)).toBe(50);

    const { error } = await unaccept(a, id);
    expect(error).toBeNull();
    expect(Number((await deal(open.id)).value)).toBe(50);
    expect((await quoteRow(id)).status).toBe('sent');
    expect((await quoteRow(id)).accepted_at).toBeNull();
  });

  test('dos cotizaciones aceptadas suman', async () => {
    const chat = await createChat(a);
    const open = await newDeal(a, chat.contactId, { value: 7 });
    const first = await sentQuote(a, chat, { total: 100 });
    const second = await sentQuote(a, chat, { total: 20 });
    await accept(a, first);
    await accept(a, second);
    expect(Number((await deal(open.id)).value)).toBe(120);

    await unaccept(a, first);
    expect(Number((await deal(open.id)).value)).toBe(20);

    await unaccept(a, second);
    expect(Number((await deal(open.id)).value)).toBe(7);
  });

  test('aceptar dos veces no cambia nada', async () => {
    const chat = await createChat(a);
    const open = await newDeal(a, chat.contactId, { value: 10 });
    const id = await sentQuote(a, chat, { total: 40 });
    await accept(a, id);
    const before = await quoteRow(id);
    const again = await accept(a, id);
    expect(again.error).toBeNull();
    expect(again.data.deal_id).toBe(open.id);
    expect(Number((await deal(open.id)).value)).toBe(40);
    const after = await quoteRow(id);
    expect(after.revision).toBe(before.revision);
    expect(Number(after.deal_previous_value)).toBe(10);
  });

  test('una no enviada no se acepta', async () => {
    const chat = await createChat(a);
    const id = await sentQuote(a, chat, { status: 'issued' });
    const { error } = await accept(a, id);
    expect(error?.message).toBe('quote_not_sent');
    expect((await quoteRow(id)).status).toBe('issued');
  });

  test('con el negocio en otra moneda y monto, no lo toca y lo dice', async () => {
    const chat = await createChat(a);
    const open = await newDeal(a, chat.contactId, {
      value: 300,
      currency: 'USD',
    });
    const id = await sentQuote(a, chat, { total: 100, currency: 'PEN' });
    const { data } = await accept(a, id);
    expect(data.deal).toBe('currency_mismatch');
    const q = await quoteRow(id);
    expect(q.status).toBe('accepted');
    expect(q.deal_id).toBeNull();
    const untouched = await deal(open.id);
    expect(Number(untouched.value)).toBe(300);
    expect(untouched.currency).toBe('USD');
  });

  test('sin embudos, se acepta sin negocio', async () => {
    const chat = await createChat(sinEmbudos);
    const id = await sentQuote(sinEmbudos, chat);
    const { data, error } = await accept(sinEmbudos, id);
    expect(error).toBeNull();
    expect(data.deal).toBe('no_pipeline');
    expect(data.deal_id).toBeNull();
    expect((await quoteRow(id)).status).toBe('accepted');
    expect(await openDeals(sinEmbudos, chat.contactId)).toHaveLength(0);
  });

  test('un negocio ganado no se toca: se crea otro', async () => {
    const chat = await createChat(a);
    const won = await newDeal(a, chat.contactId, {
      value: 999,
      status: 'won',
      closed_at: new Date().toISOString(),
    });
    const id = await sentQuote(a, chat, { total: 60 });
    const { data } = await accept(a, id);
    expect(data.deal).toBe('created');
    expect(data.deal_id).not.toBe(won.id);
    expect(Number((await deal(won.id)).value)).toBe(999);
    expect(Number((await deal(data.deal_id)).value)).toBe(60);
  });

  test('no se deshace si el negocio ya se cerró', async () => {
    const chat = await createChat(a);
    const open = await newDeal(a, chat.contactId, { value: 5 });
    const id = await sentQuote(a, chat, { total: 70 });
    await accept(a, id);
    await admin
      .from('deals')
      .update({ status: 'won', closed_at: new Date().toISOString() })
      .eq('id', open.id);

    const { error } = await unaccept(a, id);
    expect(error?.message).toBe('quote_deal_closed');
    expect((await quoteRow(id)).status).toBe('accepted');
    expect(Number((await deal(open.id)).value)).toBe(70);
  });

  test('deshacer una no aceptada falla con quote_not_accepted', async () => {
    const chat = await createChat(a);
    const id = await sentQuote(a, chat);
    const { error } = await unaccept(a, id);
    expect(error?.message).toBe('quote_not_accepted');
  });

  test('dos aceptaciones a la vez del mismo contacto crean un solo negocio', async () => {
    const chat = await createChat(a);
    const first = await sentQuote(a, chat, { total: 100 });
    const second = await sentQuote(a, chat, { total: 20 });
    const [one, two] = await Promise.all([accept(a, first), accept(a, second)]);
    expect(one.error).toBeNull();
    expect(two.error).toBeNull();
    const deals = await openDeals(a, chat.contactId);
    expect(deals).toHaveLength(1);
    expect(Number(deals[0].value)).toBe(120);
  });

  test('no acepta la de otra empresa', async () => {
    const chat = await createChat(b);
    const id = await sentQuote(b, chat);
    const { error } = await accept(a, id);
    expect(error?.message).toBe('quote_not_found');
    expect((await quoteRow(id)).status).toBe('sent');
  });
});

describe('quote_products_note', () => {
  test('resume los productos de las aceptadas', async () => {
    const chat = await createChat(a);
    const id = await sentQuote(a, chat, {
      lines: [
        { name: 'Polo básico M', quantity: 2 },
        { name: 'Tela', quantity: 1.5 },
      ],
    });
    const { data } = await accept(a, id);
    const note = await a.members.agent.client.rpc('quote_products_note', {
      p_deal: data.deal_id,
    });
    expect(note.error).toBeNull();
    expect(note.data).toBe('2 × Polo básico M, 1.5 × Tela');
  });

  test('se recorta a 300 caracteres', async () => {
    const chat = await createChat(a);
    const long = 'P'.repeat(150);
    const id = await sentQuote(a, chat, {
      lines: [
        { name: long, quantity: 1 },
        { name: long, quantity: 1 },
        { name: long, quantity: 1 },
      ],
    });
    const { data } = await accept(a, id);
    const note = await a.members.agent.client.rpc('quote_products_note', {
      p_deal: data.deal_id,
    });
    expect((note.data as string).length).toBe(300);
  });

  test('con la sesión de otra empresa devuelve null', async () => {
    const chat = await createChat(a);
    const id = await sentQuote(a, chat);
    const { data } = await accept(a, id);
    const note = await b.members.owner.client.rpc('quote_products_note', {
      p_deal: data.deal_id,
    });
    expect(note.error).toBeNull();
    expect(note.data).toBeNull();
  });
});
