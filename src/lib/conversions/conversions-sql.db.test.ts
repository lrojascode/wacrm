// Registro de envíos de ventas a anuncios (migración 097): anotar, reservar,
// terminar, recuperar, cancelar y reintentar, todo en SQL y sobre la base real.
import { randomUUID } from 'node:crypto';

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from 'vitest';

import {
  admin,
  anonClient,
  createChat,
  createCompany,
  dropCompany,
  must,
  type Company,
} from '@/test/db/harness';

interface EventRow {
  id: string;
  account_id: string;
  destination: string;
  event_name: string;
  event_id: string;
  transition_id: string;
  deal_id: string | null;
  value: number | null;
  currency: string | null;
  is_new_customer: boolean | null;
  occurred_at: string;
  status: string;
  reason: string | null;
  attempts: number;
  next_attempt_at: string;
  deadline_at: string;
  lease_token: string | null;
  lease_until: string | null;
  dispatched_at: string | null;
  test_event: boolean;
  request_body: unknown;
  provider_trace: string | null;
  retried_by: string | null;
  sent_at: string | null;
  finished_at: string | null;
}

interface Sale {
  contactId: string;
  dealId: string;
  transitionId: string;
  accountId: string;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const iso = (ms: number) => new Date(ms).toISOString();
const ago = (ms: number) => iso(Date.now() - ms);
const ahead = (ms: number) => iso(Date.now() + ms);

let a: Company;
let b: Company;

// Un embudo con las etapas que hacen de Cotizando, Ganado y Perdido.
async function withPipeline(company: Company) {
  const pipeline = await must(
    admin
      .from('pipelines')
      .insert({
        account_id: company.accountId,
        user_id: company.ownerId,
        name: 'Embudo sintético',
      })
      .select('id')
      .single()
  );
  await must(
    admin
      .from('pipeline_stages')
      .insert([
        { pipeline_id: pipeline.id, name: 'Nuevo', position: 0, role: null },
        {
          pipeline_id: pipeline.id,
          name: 'Cotizando',
          position: 1,
          role: 'quoting',
        },
        { pipeline_id: pipeline.id, name: 'Ganado', position: 2, role: 'won' },
        {
          pipeline_id: pipeline.id,
          name: 'Perdido',
          position: 3,
          role: 'lost',
        },
      ])
      .select('id')
  );
}

// Enciende el envío a Meta (desde hace un minuto, salvo que se indique otra cosa).
async function enable(company: Company, extra: Record<string, unknown> = {}) {
  await must(
    admin
      .from('meta_conversion_settings')
      .upsert({
        account_id: company.accountId,
        enabled: true,
        enabled_at: ago(MINUTE),
        dataset_id: '1234567890',
        dataset_source: 'api',
        ...extra,
      })
      .select('account_id')
  );
}

// Una venta ganada de un contacto nuevo.
async function sell(company: Company, value = 150.5): Promise<Sale> {
  const chat = await createChat(company);
  const result = await must(
    admin.rpc('deal_close', {
      p_account: company.accountId,
      p_actor: company.ownerId,
      p_request: randomUUID(),
      p_action: 'won',
      p_contact: chat.contactId,
      p_value: value,
    })
  );
  expect(result.ok).toBe(true);
  return {
    contactId: chat.contactId,
    dealId: result.deal.id,
    transitionId: result.transition_id,
    accountId: company.accountId,
  };
}

// Pasa la venta al pasado: anotada, sin plazo de deshacer y con el envío vencido.
async function due(sale: Sale) {
  await must(
    admin.rpc('meta_conversion_enqueue', {
      p_account: sale.accountId,
      p_deal: sale.dealId,
    })
  );
  await must(
    admin
      .from('deal_transitions')
      .update({ undo_until: ago(MINUTE) })
      .eq('id', sale.transitionId)
      .select('id')
  );
  await must(
    admin
      .from('conversion_events')
      .update({ next_attempt_at: ago(MINUTE) })
      .eq('transition_id', sale.transitionId)
      .select('id')
  );
}

const enqueue = async (args: { p_account?: string; p_deal?: string } = {}) =>
  (await must(admin.rpc('meta_conversion_enqueue', args))) as number;

const claim = async () =>
  (await must(
    admin.rpc('conversion_claim_due', { p_lease_seconds: 120 })
  )) as EventRow[];

async function rowOf(transitionId: string): Promise<EventRow> {
  return (await must(
    admin
      .from('conversion_events')
      .select('*')
      .eq('transition_id', transitionId)
      .single()
  )) as EventRow;
}

async function rowsOf(accountId: string): Promise<EventRow[]> {
  return (await must(
    admin.from('conversion_events').select('*').eq('account_id', accountId)
  )) as EventRow[];
}

const finish = (
  row: EventRow,
  outcome: string,
  extra: Record<string, unknown> = {}
) =>
  admin.rpc('conversion_finish', {
    p_id: row.id,
    p_token: row.lease_token,
    p_outcome: outcome,
    ...extra,
  });

// Una venta lista, reservada: devuelve la fila reservada.
async function claimed(company: Company, value?: number) {
  const sale = await sell(company, value);
  await due(sale);
  const [row] = await claim();
  expect(row).toBeDefined();
  return { sale, row };
}

// Un negocio ganado, reabierto y ganado otra vez, con el primer envío ya enviado.
async function soldTwice(company: Company) {
  const first = await sell(company);
  await due(first);
  const [row] = await claim();
  expect((await finish(row, 'sent', { p_http_status: 200 })).data).toBe('sent');
  await must(
    admin.rpc('deal_reopen', {
      p_account: company.accountId,
      p_actor: company.ownerId,
      p_request: randomUUID(),
      p_deal: first.dealId,
    })
  );
  const again = await must(
    admin.rpc('deal_close', {
      p_account: company.accountId,
      p_actor: company.ownerId,
      p_request: randomUUID(),
      p_action: 'won',
      p_deal: first.dealId,
      p_value: 200,
    })
  );
  expect(again.ok).toBe(true);
  const second: Sale = { ...first, transitionId: again.transition_id };
  await due(second);
  return { first, second };
}

async function ownerNotices(company: Company) {
  return await must(
    admin
      .from('notifications')
      .select('user_id, type')
      .eq('account_id', company.accountId)
      .eq('type', 'conversion_failed')
  );
}

beforeAll(async () => {
  a = await createCompany('conv-a');
  b = await createCompany('conv-b');
  await withPipeline(a);
  await withPipeline(b);
});

afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});

// Cada prueba parte sin ajustes, sin registro y sin negocios.
beforeEach(async () => {
  for (const company of [a, b]) {
    await admin
      .from('conversion_events')
      .delete()
      .eq('account_id', company.accountId);
    await admin
      .from('meta_conversion_settings')
      .delete()
      .eq('account_id', company.accountId);
    await admin
      .from('deal_transitions')
      .delete()
      .eq('account_id', company.accountId);
    await admin.from('deals').delete().eq('account_id', company.accountId);
    await admin
      .from('notifications')
      .delete()
      .eq('account_id', company.accountId);
  }
});

describe('anotar los envíos', () => {
  test('sin ajustes no se anota nada', async () => {
    await sell(a);
    expect(await enqueue()).toBe(0);
    expect(await rowsOf(a.accountId)).toHaveLength(0);
  });

  test('con el envío encendido, una venta deja una fila pendiente', async () => {
    await enable(a);
    const sale = await sell(a);
    expect(await enqueue()).toBeGreaterThanOrEqual(1);

    const row = await rowOf(sale.transitionId);
    const ledger = await must(
      admin
        .from('deal_transitions')
        .select('created_at, undo_until')
        .eq('id', sale.transitionId)
        .single()
    );
    const at = new Date(ledger.created_at).getTime();
    expect(row.destination).toBe('meta');
    expect(row.event_name).toBe('Purchase');
    expect(row.event_id).toBe(`deal-${sale.dealId}-purchase`);
    expect(Number(row.value)).toBe(150.5);
    expect(row.currency).toMatch(/^[A-Za-z]{3}$/);
    expect(row.is_new_customer).toBe(true);
    expect(new Date(row.occurred_at).getTime()).toBe(at);
    expect(new Date(row.next_attempt_at).getTime()).toBe(
      new Date(ledger.undo_until).getTime() + 15 * SECOND
    );
    expect(new Date(row.deadline_at).getTime()).toBe(
      at + (6 * 24 + 18) * 60 * MINUTE
    );
    expect(row.status).toBe('pending');
    expect(row.attempts).toBe(0);
  });

  test('anotar dos veces no duplica', async () => {
    await enable(a);
    await sell(a);
    expect(await enqueue()).toBeGreaterThanOrEqual(1);
    expect(await enqueue()).toBe(0);
    expect(await rowsOf(a.accountId)).toHaveLength(1);
  });

  test('las ventas anteriores al encendido no se anotan', async () => {
    await sell(a);
    await enable(a, { enabled_at: ahead(SECOND) });
    expect(await enqueue()).toBe(0);
    expect(await rowsOf(a.accountId)).toHaveLength(0);
  });

  test('una venta deshecha no se anota', async () => {
    await enable(a);
    const sale = await sell(a);
    await must(
      admin.rpc('deal_undo', {
        p_account: a.accountId,
        p_actor: a.ownerId,
        p_transition: sale.transitionId,
      })
    );
    expect(await enqueue()).toBe(0);
    expect(await rowsOf(a.accountId)).toHaveLength(0);
  });

  test('se puede anotar una sola empresa o un solo negocio', async () => {
    await enable(a);
    await enable(b);
    const inA = await sell(a);
    const inB = await sell(b);
    await sell(a);

    expect(await enqueue({ p_account: a.accountId })).toBe(2);
    expect(await rowsOf(b.accountId)).toHaveLength(0);

    expect(await enqueue({ p_deal: inB.dealId })).toBe(1);
    expect((await rowsOf(b.accountId)).map((r) => r.deal_id)).toEqual([
      inB.dealId,
    ]);
    expect((await rowsOf(a.accountId)).map((r) => r.deal_id)).toContain(
      inA.dealId
    );
  });

  test('entrar en Cotizando solo se anota si la empresa lo pidió', async () => {
    await enable(a);
    const first = await createChat(a);
    await must(
      admin.rpc('deal_set_quoting', {
        p_account: a.accountId,
        p_actor: a.ownerId,
        p_contact: first.contactId,
      })
    );
    expect(await enqueue()).toBe(0);

    // Desde ahora: lo cotizado antes de pedirlo no se anota.
    await enable(a, {
      qualified_lead_enabled: true,
      qualified_lead_enabled_at: ago(0),
    });
    const second = await createChat(a);
    const quoted = await must(
      admin.rpc('deal_set_quoting', {
        p_account: a.accountId,
        p_actor: a.ownerId,
        p_contact: second.contactId,
      })
    );
    expect(await enqueue()).toBe(1);

    const [row] = await rowsOf(a.accountId);
    expect(row.event_name).toBe('QualifiedLead');
    expect(row.event_id).toBe(`deal-${quoted.deal.id}-qualified`);
    expect(row.event_id.endsWith('-qualified')).toBe(true);
    expect(row.value).toBeNull();
    expect(new Date(row.next_attempt_at).getTime()).toBe(
      new Date(row.occurred_at).getTime() + 30 * SECOND
    );
  });
});

describe('reservar el siguiente', () => {
  test('no se reserva mientras se puede deshacer', async () => {
    await enable(a);
    const sale = await sell(a);
    await enqueue();
    await must(
      admin
        .from('conversion_events')
        .update({ next_attempt_at: ago(MINUTE) })
        .eq('transition_id', sale.transitionId)
        .select('id')
    );
    const undoUntil = await must(
      admin
        .from('deal_transitions')
        .select('undo_until')
        .eq('id', sale.transitionId)
        .single()
    );

    expect(await claim()).toEqual([]);
    const row = await rowOf(sale.transitionId);
    expect(row.status).toBe('pending');
    expect(new Date(row.next_attempt_at).getTime()).toBe(
      new Date(undoUntil.undo_until).getTime() + 15 * SECOND
    );
  });

  test('dos pasadas a la vez reservan una sola vez', async () => {
    await enable(a);
    const sale = await sell(a);
    await due(sale);

    const [one, two] = await Promise.all([claim(), claim()]);
    expect(one.length + two.length).toBe(1);
    const row = await rowOf(sale.transitionId);
    expect(row.status).toBe('sending');
    expect(row.attempts).toBe(1);
    expect(row.lease_token).not.toBeNull();
  });

  test('una venta deshecha no se reserva', async () => {
    await enable(a);
    const sale = await sell(a);
    await enqueue();
    await must(
      admin
        .from('deal_transitions')
        .update({ undone_at: iso(Date.now()) })
        .eq('id', sale.transitionId)
        .select('id')
    );
    await due(sale);

    expect(await claim()).toEqual([]);
    const row = await rowOf(sale.transitionId);
    expect(row.status).toBe('cancelled');
    expect(row.reason).toBe('undone');
    expect(row.finished_at).not.toBeNull();
  });

  test('un negocio reabierto antes del envío no sale', async () => {
    await enable(a);
    const sale = await sell(a);
    await due(sale);
    await must(
      admin.rpc('deal_reopen', {
        p_account: a.accountId,
        p_actor: a.ownerId,
        p_request: randomUUID(),
        p_deal: sale.dealId,
      })
    );

    expect(await claim()).toEqual([]);
    const row = await rowOf(sale.transitionId);
    expect(row.status).toBe('skipped');
    expect(row.reason).toBe('reopened');
  });

  test('un negocio borrado antes del envío no sale', async () => {
    await enable(a);
    const sale = await sell(a);
    await enqueue();
    await must(admin.from('deals').delete().eq('id', sale.dealId).select('id'));
    await due(sale);

    expect(await claim()).toEqual([]);
    const row = await rowOf(sale.transitionId);
    expect(row.status).toBe('skipped');
    expect(row.reason).toBe('deal_deleted');
    expect(row.deal_id).toBeNull();
  });

  test('pasada la fecha límite no se envía y avisa', async () => {
    await enable(a);
    const sale = await sell(a);
    await enqueue();
    await must(
      admin
        .from('conversion_events')
        .update({ deadline_at: ago(MINUTE) })
        .eq('transition_id', sale.transitionId)
        .select('id')
    );
    await due(sale);

    expect(await claim()).toEqual([]);
    const row = await rowOf(sale.transitionId);
    expect(row.status).toBe('failed');
    expect(row.reason).toBe('expired');
    const notices = await ownerNotices(a);
    expect(notices.map((n) => n.user_id)).toEqual([a.ownerId]);
    expect(notices.some((n) => n.user_id === a.members.agent.userId)).toBe(
      false
    );
  });

  test('un negocio ganado dos veces se envía una', async () => {
    await enable(a);
    const { first, second } = await soldTwice(a);

    expect(await claim()).toEqual([]);
    const one = await rowOf(first.transitionId);
    const two = await rowOf(second.transitionId);
    expect(one.status).toBe('sent');
    expect(two.status).toBe('skipped');
    expect(two.reason).toBe('already_sent');
    expect(two.event_id).toBe(one.event_id);
  });

  test('la base no admite dos envíos vivos del mismo negocio', async () => {
    await enable(a);
    const { second } = await soldTwice(a);
    await claim();

    const { error } = await admin
      .from('conversion_events')
      .update({
        status: 'sent',
        reason: null,
        sent_at: iso(Date.now()),
        finished_at: iso(Date.now()),
      })
      .eq('transition_id', second.transitionId);
    expect(error?.code).toBe('23505');
  });
});

describe('marcar la salida y terminar', () => {
  test('marcar la salida exige la reserva', async () => {
    await enable(a);
    const { sale, row } = await claimed(a);
    const body = { event_name: 'Purchase' };

    const wrong = await admin.rpc('conversion_mark_dispatched', {
      p_id: row.id,
      p_token: randomUUID(),
      p_attribution: null,
      p_request: body,
      p_test: false,
      p_window_days: 7,
    });
    expect(wrong.data).toBe(false);
    expect((await rowOf(sale.transitionId)).dispatched_at).toBeNull();

    const right = await admin.rpc('conversion_mark_dispatched', {
      p_id: row.id,
      p_token: row.lease_token,
      p_attribution: null,
      p_request: body,
      p_test: true,
      p_window_days: 7,
    });
    expect(right.data).toBe(true);
    const after = await rowOf(sale.transitionId);
    expect(after.dispatched_at).not.toBeNull();
    expect(after.request_body).toEqual(body);
    expect(after.test_event).toBe(true);
  });

  test('enviado', async () => {
    await enable(a);
    const { sale, row } = await claimed(a);

    const done = await finish(row, 'sent', {
      p_trace: 'T1',
      p_http_status: 200,
    });
    expect(done.data).toBe('sent');
    const after = await rowOf(sale.transitionId);
    expect(after.status).toBe('sent');
    expect(after.sent_at).not.toBeNull();
    expect(after.finished_at).not.toBeNull();
    expect(after.provider_trace).toBe('T1');
    expect(after.lease_token).toBeNull();
    expect(after.reason).toBeNull();
  });

  test('un error temporal vuelve a la cola con espera creciente', async () => {
    await enable(a);
    const sale = await sell(a);
    const waits = [60, 300, 1800, 7200];

    for (const [index, seconds] of waits.entries()) {
      await due(sale);
      const [row] = await claim();
      expect(row.attempts).toBe(index + 1);
      expect((await finish(row, 'retry', { p_detail: 'meta:2' })).data).toBe(
        'pending'
      );
      const after = await rowOf(sale.transitionId);
      expect(after.status).toBe('pending');
      const delta =
        (new Date(after.next_attempt_at).getTime() - Date.now()) / SECOND;
      expect(Math.abs(delta - seconds)).toBeLessThan(5);
    }

    await due(sale);
    const [last] = await claim();
    expect((await finish(last, 'retry', { p_detail: 'meta:2' })).data).toBe(
      'failed'
    );
    const after = await rowOf(sale.transitionId);
    expect(after.status).toBe('failed');
    expect(after.reason).toBe('retries_exhausted');
    expect(after.attempts).toBe(5);
    expect(await ownerNotices(a)).toHaveLength(1);
  });

  test('un reintento que caería tras la fecha límite caduca', async () => {
    await enable(a);
    const sale = await sell(a);
    await enqueue();
    await must(
      admin
        .from('conversion_events')
        .update({ deadline_at: ahead(30 * SECOND) })
        .eq('transition_id', sale.transitionId)
        .select('id')
    );
    await due(sale);
    const [row] = await claim();

    expect((await finish(row, 'retry')).data).toBe('failed');
    const after = await rowOf(sale.transitionId);
    expect(after.status).toBe('failed');
    expect(after.reason).toBe('expired');
  });

  test('terminar con una reserva ajena no cambia nada', async () => {
    await enable(a);
    const { sale, row } = await claimed(a);

    const result = await admin.rpc('conversion_finish', {
      p_id: row.id,
      p_token: randomUUID(),
      p_outcome: 'sent',
    });
    expect(result.error).toBeNull();
    expect(result.data).toBeNull();
    expect((await rowOf(sale.transitionId)).status).toBe('sending');
  });

  test('terminar pide un motivo cuando no se envía', async () => {
    await enable(a);
    const { row } = await claimed(a);

    expect((await finish(row, 'skipped')).error).not.toBeNull();
    expect((await finish(row, 'otro')).error).not.toBeNull();
  });
});

describe('recuperar, cancelar y reintentar', () => {
  test('una reserva caducada sin salida vuelve a la cola', async () => {
    await enable(a);
    const { sale, row } = await claimed(a);
    await must(
      admin
        .from('conversion_events')
        .update({ lease_until: ago(MINUTE) })
        .eq('id', row.id)
        .select('id')
    );

    expect(
      await must(admin.rpc('conversion_recover_stale'))
    ).toBeGreaterThanOrEqual(1);
    const after = await rowOf(sale.transitionId);
    expect(after.status).toBe('pending');
    expect(after.attempts).toBe(0);
  });

  test('una reserva caducada tras salir queda sin confirmar y avisa', async () => {
    await enable(a);
    const { sale, row } = await claimed(a);
    const marked = await admin.rpc('conversion_mark_dispatched', {
      p_id: row.id,
      p_token: row.lease_token,
      p_attribution: null,
      p_request: { event_name: 'Purchase' },
      p_test: false,
      p_window_days: 7,
    });
    expect(marked.data).toBe(true);
    await must(
      admin
        .from('conversion_events')
        .update({ lease_until: ago(MINUTE) })
        .eq('id', row.id)
        .select('id')
    );

    await must(admin.rpc('conversion_recover_stale'));
    const after = await rowOf(sale.transitionId);
    expect(after.status).toBe('unknown');
    expect(after.reason).toBe('no_response');
    expect((await ownerNotices(a)).map((n) => n.user_id)).toEqual([a.ownerId]);
    expect(await claim()).toEqual([]);
  });

  test('como mucho un aviso al día por empresa', async () => {
    await enable(a);
    const one = await sell(a);
    const two = await sell(a);
    await enqueue();
    await must(
      admin
        .from('conversion_events')
        .update({ deadline_at: ago(MINUTE) })
        .eq('account_id', a.accountId)
        .select('id')
    );
    await due(one);
    await due(two);

    expect(await claim()).toEqual([]);
    const rows = await rowsOf(a.accountId);
    expect(rows.every((r) => r.status === 'failed')).toBe(true);
    expect(await ownerNotices(a)).toHaveLength(1);
  });

  test('reintentar a mano', async () => {
    await enable(a);
    await enable(b);

    // Un envío fallido.
    const failed = await claimed(a);
    await finish(failed.row, 'failed', { p_reason: 'token_invalid' });
    expect(
      (
        await admin.rpc('conversion_retry', {
          p_account: a.accountId,
          p_id: failed.row.id,
          p_actor: a.ownerId,
        })
      ).data
    ).toBe('ok');
    const retried = await rowOf(failed.sale.transitionId);
    expect(retried.status).toBe('pending');
    expect(retried.attempts).toBe(0);
    expect(retried.reason).toBeNull();
    expect(retried.retried_by).toBe(a.ownerId);

    // Uno ya enviado no se repite.
    const sent = await claimed(a);
    await finish(sent.row, 'sent');
    expect(
      (
        await admin.rpc('conversion_retry', {
          p_account: a.accountId,
          p_id: sent.row.id,
          p_actor: a.ownerId,
        })
      ).data
    ).toBe('not_retryable');

    // Uno fallido y pasado de fecha.
    const old = await claimed(a);
    await finish(old.row, 'failed', { p_reason: 'token_invalid' });
    await must(
      admin
        .from('conversion_events')
        .update({ deadline_at: ago(MINUTE) })
        .eq('id', old.row.id)
        .select('id')
    );
    expect(
      (
        await admin.rpc('conversion_retry', {
          p_account: a.accountId,
          p_id: old.row.id,
          p_actor: a.ownerId,
        })
      ).data
    ).toBe('expired');

    // Una fila de otra empresa no se toca.
    const other = await claimed(b);
    await finish(other.row, 'failed', { p_reason: 'token_invalid' });
    expect(
      (
        await admin.rpc('conversion_retry', {
          p_account: a.accountId,
          p_id: other.row.id,
          p_actor: a.ownerId,
        })
      ).data
    ).toBe('not_found');
    expect((await rowOf(other.sale.transitionId)).status).toBe('failed');
  });

  test('reintentar un envío cuyo negocio ya se envió', async () => {
    await enable(a);
    const { first, second } = await soldTwice(a);
    await claim();
    const sentRow = await rowOf(first.transitionId);
    const dup = await rowOf(second.transitionId);
    expect(sentRow.status).toBe('sent');
    await must(
      admin
        .from('conversion_events')
        .update({ status: 'failed', reason: 'token_invalid' })
        .eq('id', dup.id)
        .select('id')
    );

    const result = await admin.rpc('conversion_retry', {
      p_account: a.accountId,
      p_id: dup.id,
      p_actor: a.ownerId,
    });
    expect(result.data).toBe('already_sent');
  });

  test('deshacer cancela lo pendiente', async () => {
    await enable(a);
    const undone = await sell(a);
    await enqueue();
    await must(
      admin.rpc('deal_undo', {
        p_account: a.accountId,
        p_actor: a.ownerId,
        p_transition: undone.transitionId,
      })
    );
    expect(
      await must(
        admin.rpc('conversion_cancel_undone', {
          p_account: a.accountId,
          p_transition: undone.transitionId,
        })
      )
    ).toBe(1);
    const row = await rowOf(undone.transitionId);
    expect(row.status).toBe('cancelled');
    expect(row.reason).toBe('undone');

    const standing = await sell(a);
    await enqueue();
    expect(
      await must(
        admin.rpc('conversion_cancel_undone', {
          p_account: a.accountId,
          p_transition: standing.transitionId,
        })
      )
    ).toBe(0);
    expect((await rowOf(standing.transitionId)).status).toBe('pending');
  });
});

describe('quién puede tocar el registro', () => {
  const calls: Array<[string, Record<string, unknown>]> = [
    ['conversion_notify_owner', { p_event: randomUUID() }],
    ['meta_conversion_enqueue', {}],
    [
      'conversion_cancel_undone',
      { p_account: randomUUID(), p_transition: randomUUID() },
    ],
    ['conversion_recover_stale', {}],
    ['conversion_claim_due', { p_lease_seconds: 120 }],
    [
      'conversion_mark_dispatched',
      {
        p_id: randomUUID(),
        p_token: randomUUID(),
        p_attribution: null,
        p_request: {},
        p_test: false,
        p_window_days: 7,
      },
    ],
    [
      'conversion_finish',
      { p_id: randomUUID(), p_token: randomUUID(), p_outcome: 'sent' },
    ],
    [
      'conversion_retry',
      { p_account: randomUUID(), p_id: randomUUID(), p_actor: randomUUID() },
    ],
  ];

  test('solo el servidor ejecuta, lee y escribe', async () => {
    await enable(a);
    const sale = await sell(a);
    await enqueue();
    const before = await rowOf(sale.transitionId);

    for (const client of [a.members.owner.client, anonClient()]) {
      for (const [name, args] of calls) {
        const { error } = await client.rpc(name, args);
        expect(error, name).not.toBeNull();
      }
      for (const [table, column] of [
        ['conversion_events', 'id'],
        ['meta_conversion_settings', 'account_id'],
      ] as const) {
        const read = await client.from(table).select(column);
        expect(read.error !== null || (read.data ?? []).length === 0).toBe(
          true
        );
      }
      const insertEvent = await client.from('conversion_events').insert({
        account_id: a.accountId,
        destination: 'meta',
        event_name: 'Purchase',
        event_id: 'x',
        transition_id: sale.transitionId,
        occurred_at: iso(Date.now()),
        next_attempt_at: iso(Date.now()),
        deadline_at: iso(Date.now()),
      });
      expect(insertEvent.error).not.toBeNull();
      await client
        .from('conversion_events')
        .update({ status: 'failed', reason: 'x' })
        .eq('id', before.id);
      const insertSettings = await client
        .from('meta_conversion_settings')
        .insert({ account_id: b.accountId, enabled: false });
      expect(insertSettings.error).not.toBeNull();
      await client
        .from('meta_conversion_settings')
        .update({ enabled: false })
        .eq('account_id', a.accountId);
    }

    expect(await rowOf(sale.transitionId)).toEqual(before);
    const settings = await must(
      admin
        .from('meta_conversion_settings')
        .select('enabled')
        .eq('account_id', a.accountId)
        .single()
    );
    expect(settings.enabled).toBe(true);
    expect(await rowsOf(b.accountId)).toHaveLength(0);
  });
});

describe('avisos y auditoría', () => {
  test('el aviso nuevo convive con los anteriores', async () => {
    const base = {
      account_id: a.accountId,
      user_id: a.ownerId,
      title: 't',
      body: 'b',
    };
    const failed = await admin
      .from('notifications')
      .insert({ ...base, type: 'conversion_failed' });
    const scheduled = await admin
      .from('notifications')
      .insert({ ...base, type: 'scheduled_message_failed' });
    const unknown = await admin
      .from('notifications')
      .insert({ ...base, type: 'inventado' });

    expect(failed.error).toBeNull();
    expect(scheduled.error).toBeNull();
    expect(unknown.error).not.toBeNull();
  });

  test('los cambios de ajustes quedan en la auditoría sin el token', async () => {
    await enable(a);
    await must(
      admin
        .from('meta_conversion_settings')
        .update({ access_token_encrypted: 'a:b:c' })
        .eq('account_id', a.accountId)
        .select('account_id')
    );

    const log = await must(
      admin
        .from('audit_log')
        .select('action, details')
        .eq('account_id', a.accountId)
        .like('action', 'meta_conversions.%')
    );
    const actions = log.map((l) => l.action);
    expect(actions).toContain('meta_conversions.created');
    expect(actions).toContain('meta_conversions.updated');
    const text = JSON.stringify(log.map((l) => l.details));
    expect(text).toContain('secrets_changed');
    expect(text).not.toContain('a:b:c');
  });
});
