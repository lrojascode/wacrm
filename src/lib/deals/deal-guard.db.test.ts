// Protección de la migración 096: desde una sesión de navegador un negocio no
// se cierra, no se reabre y, ya cerrado, no cambia de monto ni de etapa. El
// servidor (cliente de servicio, sin sesión) sigue pudiendo todo.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';

import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  must,
  type Company,
} from '@/test/db/harness';

let a: Company;
let contactId: string;
let pipelineId: string;
const stage: Record<'open' | 'other' | 'quoting' | 'won' | 'lost', string> = {
  open: '',
  other: '',
  quoting: '',
  won: '',
  lost: '',
};

const agent = () => a.members.agent.client;

async function newDeal(extra: Record<string, unknown> = {}) {
  return must(
    admin
      .from('deals')
      .insert({
        account_id: a.accountId,
        user_id: a.ownerId,
        pipeline_id: pipelineId,
        stage_id: stage.open,
        contact_id: contactId,
        title: 'Negocio de prueba',
        value: 100,
        ...extra,
      })
      .select()
      .single()
  );
}
async function closedDeal() {
  return newDeal({
    status: 'won',
    closed_at: new Date().toISOString(),
    stage_id: stage.won,
  });
}
async function reload(id: string) {
  return must(admin.from('deals').select().eq('id', id).single());
}

beforeAll(async () => {
  a = await createCompany('cierre-estricto');
  contactId = (await createChat(a)).contactId;
  pipelineId = (
    await must(
      admin
        .from('pipelines')
        .insert({ account_id: a.accountId, user_id: a.ownerId, name: 'Ventas' })
        .select('id')
        .single()
    )
  ).id;
  const roles = [
    ['open', null],
    ['other', null],
    ['quoting', 'quoting'],
    ['won', 'won'],
    ['lost', 'lost'],
  ] as const;
  for (const [index, [key, role]] of roles.entries()) {
    stage[key] = (
      await must(
        admin
          .from('pipeline_stages')
          .insert({ pipeline_id: pipelineId, name: key, position: index, role })
          .select('id')
          .single()
      )
    ).id;
  }
});
afterAll(() => dropCompany(a));

it('el navegador no cierra un negocio', async () => {
  const deal = await newDeal();
  const { error } = await agent()
    .from('deals')
    .update({ status: 'won' })
    .eq('id', deal.id);
  expect(error?.code).toBe('42501');
  expect((await reload(deal.id)).status).toBe('open');
});

it('ni pone fecha de cierre, motivo, productos, autor o cliente nuevo', async () => {
  const deal = await newDeal();
  const columns: Array<Record<string, unknown>> = [
    { closed_at: new Date().toISOString() },
    { lost_reason_id: randomUUID() },
    { lost_reason_note: 'x' },
    { products_note: 'x' },
    { closed_by: a.ownerId },
    { is_new_customer: true },
  ];
  for (const change of columns) {
    const { error } = await agent()
      .from('deals')
      .update(change)
      .eq('id', deal.id);
    expect(error?.code, JSON.stringify(change)).toBe('42501');
  }
});

it('ni crea un negocio ya cerrado', async () => {
  const base = {
    account_id: a.accountId,
    user_id: a.members.agent.userId,
    pipeline_id: pipelineId,
    stage_id: stage.open,
    title: 'Nuevo',
  };
  for (const extra of [
    { status: 'won' },
    { status: 'lost' },
    { closed_at: new Date().toISOString() },
  ]) {
    const { error } = await agent()
      .from('deals')
      .insert({ ...base, ...extra });
    expect(error?.code, JSON.stringify(extra)).toBe('42501');
  }
});

it('ni mete un negocio abierto en Ganados o Perdidos', async () => {
  const deal = await newDeal();
  for (const target of [stage.won, stage.lost]) {
    const { error } = await agent()
      .from('deals')
      .update({ stage_id: target })
      .eq('id', deal.id);
    expect(error?.code).toBe('42501');
    const created = await agent().from('deals').insert({
      account_id: a.accountId,
      user_id: a.members.agent.userId,
      pipeline_id: pipelineId,
      stage_id: target,
      title: 'Directo a cierre',
    });
    expect(created.error?.code).toBe('42501');
  }
  expect((await reload(deal.id)).stage_id).toBe(stage.open);
});

it('un negocio cerrado no cambia de monto, moneda ni etapa', async () => {
  const deal = await closedDeal();
  for (const change of [
    { value: 5 },
    { currency: 'EUR' },
    { stage_id: stage.other },
  ]) {
    const { error } = await agent()
      .from('deals')
      .update(change)
      .eq('id', deal.id);
    expect(error?.code, JSON.stringify(change)).toBe('42501');
  }
  const after = await reload(deal.id);
  expect([after.value, after.stage_id]).toEqual([100, stage.won]);
});

it('sí edita lo demás', async () => {
  const open = await newDeal();
  const seller = await must(
    admin
      .from('profiles')
      .select('id')
      .eq('user_id', a.members.agent.userId)
      .single()
  );
  for (const change of [
    { title: 'Otro título' },
    { value: 250 },
    { notes: 'nota' },
    { assigned_to: seller.id },
    { expected_close_date: '2027-01-31' },
    { stage_id: stage.other },
    { stage_id: stage.quoting },
  ]) {
    const { error } = await agent()
      .from('deals')
      .update(change)
      .eq('id', open.id);
    expect(error, JSON.stringify(change)).toBeNull();
  }
  const closed = await closedDeal();
  const edit = await agent()
    .from('deals')
    .update({ title: 'Cerrado', notes: 'ok' })
    .eq('id', closed.id);
  expect(edit.error).toBeNull();
});

it('sí crea un negocio abierto, como el formulario', async () => {
  const { error } = await agent().from('deals').insert({
    account_id: a.accountId,
    user_id: a.members.agent.userId,
    pipeline_id: pipelineId,
    stage_id: stage.open,
    title: 'Desde el formulario',
    status: 'open',
  });
  expect(error).toBeNull();
});

it('el servidor sigue pudiendo cerrar, deshacer y reabrir', async () => {
  const deal = await newDeal();
  const closed = await must(
    admin.rpc('deal_close', {
      p_account: a.accountId,
      p_actor: a.ownerId,
      p_request: randomUUID(),
      p_action: 'won',
      p_deal: deal.id,
      p_value: 120,
    })
  );
  expect(closed).toMatchObject({ ok: true });
  expect((await reload(deal.id)).status).toBe('won');

  const undone = await must(
    admin.rpc('deal_undo', {
      p_account: a.accountId,
      p_actor: a.ownerId,
      p_transition: (closed as { transition_id: string }).transition_id,
    })
  );
  expect(undone).toMatchObject({ ok: true });
  expect((await reload(deal.id)).status).toBe('open');

  await must(
    admin.rpc('deal_close', {
      p_account: a.accountId,
      p_actor: a.ownerId,
      p_request: randomUUID(),
      p_action: 'lost',
      p_deal: deal.id,
    })
  );
  const reopened = await must(
    admin.rpc('deal_reopen', {
      p_account: a.accountId,
      p_actor: a.ownerId,
      p_request: randomUUID(),
      p_deal: deal.id,
    })
  );
  expect(reopened).toMatchObject({ ok: true });
  expect((await reload(deal.id)).status).toBe('open');

  const direct = await admin
    .from('deals')
    .update({ status: 'won' })
    .eq('id', deal.id);
  expect(direct.error).toBeNull();
});

it('borrar un contacto desde una sesión con permiso sigue vaciando el texto del cierre', async () => {
  const chat = await createChat(a);
  const deal = await closedDeal();
  await must(
    admin
      .from('deals')
      .update({
        contact_id: chat.contactId,
        products_note: 'Pedido',
        lost_reason_note: 'Detalle',
      })
      .eq('id', deal.id)
      .select()
  );
  const { error } = await a.members.owner.client
    .from('contacts')
    .delete()
    .eq('id', chat.contactId);
  expect(error).toBeNull();
  const after = await reload(deal.id);
  expect([after.products_note, after.lost_reason_note]).toEqual([null, null]);
});

it('borrar un contacto vacía también el texto del cierre guardado en el historial', async () => {
  const chat = await createChat(a);
  const reason = await must(
    admin
      .from('deal_loss_reasons')
      .insert({
        account_id: a.accountId,
        label: `Otro ${randomUUID()}`,
        allows_note: true,
      })
      .select('id')
      .single()
  );
  const step = (
    rpc: 'deal_close' | 'deal_reopen',
    args: Record<string, unknown>
  ) =>
    must(
      admin.rpc(rpc, {
        p_account: a.accountId,
        p_actor: a.ownerId,
        p_request: randomUUID(),
        ...args,
      })
    );
  const won = await step('deal_close', {
    p_action: 'won',
    p_contact: chat.contactId,
    p_value: 100,
    p_products: 'Pedido de prueba',
  });
  expect(won.ok).toBe(true);
  const dealId = won.deal.id;
  // Reabrir guarda cómo estaba: con el texto del cierre.
  expect((await step('deal_reopen', { p_deal: dealId })).ok).toBe(true);
  expect(
    (
      await step('deal_close', {
        p_action: 'lost',
        p_deal: dealId,
        p_reason: reason.id,
        p_note: 'Detalle de prueba',
      })
    ).ok
  ).toBe(true);
  expect((await step('deal_reopen', { p_deal: dealId })).ok).toBe(true);

  const texts = async () =>
    (
      await must(
        admin.from('deal_transitions').select('previous').eq('deal_id', dealId)
      )
    ).flatMap((row: { previous: Record<string, unknown> }) =>
      [row.previous.products_note, row.previous.lost_reason_note].filter(
        (value) => value != null
      )
    );
  // Cada paso guarda una copia: el mismo texto puede estar varias veces.
  expect(new Set(await texts())).toEqual(
    new Set(['Detalle de prueba', 'Pedido de prueba'])
  );

  const { error } = await a.members.owner.client
    .from('contacts')
    .delete()
    .eq('id', chat.contactId);
  expect(error).toBeNull();
  expect(await texts()).toEqual([]);
  // Lo demás del historial sigue: deshacer y los informes lo usan.
  expect(
    await must(
      admin.from('deal_transitions').select('id').eq('deal_id', dealId)
    )
  ).toHaveLength(4);
});

it('un negocio que ya estaba abierto en Ganados se puede seguir editando', async () => {
  const deal = await newDeal({ stage_id: stage.won });
  const { error } = await agent()
    .from('deals')
    .update({ title: 'Sigue editable' })
    .eq('id', deal.id);
  expect(error).toBeNull();
});
