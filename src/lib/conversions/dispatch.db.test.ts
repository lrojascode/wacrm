// Envío de ventas a anuncios sobre la base real, con Meta simulada.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vitest';

import { encrypt } from '@/lib/whatsapp/encryption';
import {
  admin,
  createCompany,
  dropCompany,
  must,
  provider,
  type Company,
  type ProviderCall,
} from '@/test/db/harness';
import { dispatchDueConversions } from './dispatch';
import {
  MINUTE,
  SECOND,
  adTouch,
  ago,
  cleanCompany,
  due,
  enable,
  newChat,
  rowOf,
  rowsOf,
  sell,
  withPipeline,
  type Sale,
} from './db-fixtures';

let a: Company;
let b: Company;

const run = () => dispatchDueConversions();
const events = () =>
  provider.calls.filter((call) => call.url.endsWith('/events'));
const accepted = (call: ProviderCall) =>
  call.url.endsWith('/events')
    ? Response.json({ events_received: 1, messages: [], fbtrace_id: 'T1' })
    : undefined;
const metaError = (status: number, error: Record<string, unknown>) => () =>
  Response.json(
    { error: { type: 'OAuthException', fbtrace_id: 'F1', ...error } },
    { status }
  );

// Anota la venta con la primera pasada, la vence y la deja lista para la siguiente.
async function ready(sale: Sale) {
  await run();
  await due(sale);
}

// Venta de un contacto que llegó por un anuncio hace `days` días.
async function adSale(
  company: Company,
  days = 2,
  clid: string | null = 'clic-sintetico-0001'
) {
  const chat = await newChat(company);
  await adTouch(company, chat, days, clid);
  const sale = await sell(company, 150.5, chat);
  return { chat, sale };
}

// Adelanta el próximo intento de la fila.
const retryNow = (sale: Sale) =>
  must(
    admin
      .from('conversion_events')
      .update({ next_attempt_at: ago(MINUTE) })
      .eq('transition_id', sale.transitionId)
      .select('id')
  );

beforeAll(async () => {
  a = await createCompany('disp-a');
  b = await createCompany('disp-b');
  await withPipeline(a);
  await withPipeline(b);
});

afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});

beforeEach(async () => {
  vi.restoreAllMocks();
  provider.reset();
  provider.meta = accepted;
  await cleanCompany(a);
  await cleanCompany(b);
});

describe('envío de una venta', () => {
  test('una venta de un contacto que llegó por anuncio se envía una vez', async () => {
    await enable(a);
    const { chat, sale } = await adSale(a);
    await ready(sale);
    await run();

    expect(events()).toHaveLength(1);
    const call = events()[0];
    expect(call.url).toBe(
      'https://graph.facebook.com/v27.0/900000000000001/events'
    );
    expect(call.method).toBe('POST');
    const ledger = await must(
      admin
        .from('deal_transitions')
        .select('created_at')
        .eq('id', sale.transitionId)
        .single()
    );
    expect(call.body.data[0]).toEqual({
      event_name: 'Purchase',
      event_time: Math.floor(Date.parse(ledger.created_at) / 1000),
      event_id: `deal-${sale.dealId}-purchase`,
      action_source: 'business_messaging',
      messaging_channel: 'whatsapp',
      user_data: {
        whatsapp_business_account_id: '100000000000001',
        ctwa_clid: 'clic-sintetico-0001',
      },
      custom_data: {
        currency: expect.stringMatching(/^[A-Z]{3}$/),
        value: 150.5,
      },
    });
    const row = await rowOf(sale.transitionId);
    const touch = await must(
      admin
        .from('attribution_events')
        .select('id')
        .eq('contact_id', chat.contactId)
        .single()
    );
    expect(row.status).toBe('sent');
    expect(row.sent_at).not.toBeNull();
    expect(row.attribution_event_id).toBe(touch.id);
    expect(row.window_days).toBe(7);
    expect(row.provider_trace).toBe('T1');
    expect(row.http_status).toBe(200);
    expect(row.response_body?.events_received).toBe(1);
    expect(JSON.stringify(row.request_body)).not.toContain(
      'clic-sintetico-0001'
    );
  });

  test('repetir la pasada no vuelve a enviar', async () => {
    await enable(a);
    const { sale } = await adSale(a);
    await ready(sale);
    await run();
    await run();
    await run();
    expect(events()).toHaveLength(1);
  });

  test('el contacto no llegó por anuncio', async () => {
    await enable(a);
    const sale = await sell(a);
    await ready(sale);
    await run();
    const row = await rowOf(sale.transitionId);
    expect([row.status, row.reason]).toEqual(['skipped', 'no_ad']);
    expect(events()).toHaveLength(0);
  });

  test('el anuncio es anterior a la ventana', async () => {
    await enable(a);
    const { sale } = await adSale(a, 8);
    await ready(sale);
    await run();
    const row = await rowOf(sale.transitionId);
    expect([row.status, row.reason]).toEqual(['skipped', 'outside_window']);
    expect(row.window_days).toBe(7);
    expect(row.attribution_event_id).not.toBeNull();
  });

  test('la ventana es la de la empresa', async () => {
    await enable(a, { attribution_window_days: 14 });
    const { sale } = await adSale(a, 8);
    await ready(sale);
    await run();
    expect((await rowOf(sale.transitionId)).status).toBe('sent');
  });

  test('el anuncio no trae identificador de clic', async () => {
    await enable(a);
    const { sale } = await adSale(a, 1, null);
    await ready(sale);
    await run();
    const row = await rowOf(sale.transitionId);
    expect([row.status, row.reason]).toEqual([
      'skipped',
      'ad_without_click_id',
    ]);
  });

  test('un clic posterior a la venta no cuenta', async () => {
    await enable(a);
    const chat = await newChat(a);
    const sale = await sell(a, 150.5, chat);
    await adTouch(
      a,
      chat,
      0,
      'clic-tardio',
      new Date(Date.now() + 5 * SECOND).toISOString()
    );
    await ready(sale);
    await run();
    const row = await rowOf(sale.transitionId);
    expect([row.status, row.reason]).toEqual(['skipped', 'no_ad']);
  });

  test('deshacer cancela', async () => {
    await enable(a);
    const { sale } = await adSale(a);
    await run();
    await must(
      admin.rpc('deal_undo', {
        p_account: a.accountId,
        p_actor: a.ownerId,
        p_transition: sale.transitionId,
      })
    );
    await due(sale);
    await run();
    expect(events()).toHaveLength(0);
    const row = await rowOf(sale.transitionId);
    expect([row.status, row.reason]).toEqual(['cancelled', 'undone']);
  });

  test('apagar antes de que salga', async () => {
    await enable(a);
    const { sale } = await adSale(a);
    await run();
    await must(
      admin
        .from('meta_conversion_settings')
        .update({ enabled: false, enabled_at: null })
        .eq('account_id', a.accountId)
        .select('account_id')
    );
    await due(sale);
    await run();
    const row = await rowOf(sale.transitionId);
    expect([row.status, row.reason]).toEqual(['skipped', 'disabled']);
    expect(events()).toHaveLength(0);
  });
});

describe('respuestas de Meta', () => {
  test('Meta rechaza el token', async () => {
    await enable(a);
    const { sale } = await adSale(a);
    provider.meta = metaError(401, { code: 190 });
    await ready(sale);
    const result = await run();
    const row = await rowOf(sale.transitionId);
    expect([row.status, row.reason]).toEqual(['failed', 'token_invalid']);
    expect(row.error_code).toBe(190);
    expect(row.http_status).toBe(401);
    expect(row.provider_trace).toBe('F1');
    expect(result.failed).toBe(0);
    const notices = await must(
      admin
        .from('notifications')
        .select('type')
        .eq('account_id', a.accountId)
        .eq('type', 'conversion_failed')
    );
    expect(notices.length).toBeGreaterThan(0);
  });

  test('falta el permiso', async () => {
    await enable(a);
    const { sale } = await adSale(a);
    provider.meta = metaError(403, { code: 200 });
    await ready(sale);
    await run();
    const row = await rowOf(sale.transitionId);
    expect([row.status, row.reason]).toEqual(['failed', 'permission_denied']);
  });

  test('Meta rechaza el evento', async () => {
    await enable(a);
    const { sale } = await adSale(a);
    provider.meta = metaError(400, { code: 100, error_subcode: 2804066 });
    await ready(sale);
    await run();
    const row = await rowOf(sale.transitionId);
    expect([row.status, row.reason]).toEqual(['failed', 'rejected']);
    expect(row.error_subcode).toBe(2804066);
    await retryNow(sale);
    await run();
    expect(events()).toHaveLength(1);
  });

  test('un error temporal se reintenta y luego sale', async () => {
    await enable(a);
    const { sale } = await adSale(a);
    provider.meta = metaError(500, { code: 2 });
    await ready(sale);
    await run();
    let row = await rowOf(sale.transitionId);
    expect(row.status).toBe('pending');
    expect(row.attempts).toBe(1);
    const wait = Date.parse(row.next_attempt_at) - Date.now();
    expect(wait).toBeGreaterThan(30 * SECOND);
    expect(wait).toBeLessThan(90 * SECOND);

    provider.meta = accepted;
    await retryNow(sale);
    await run();
    row = await rowOf(sale.transitionId);
    expect(row.status).toBe('sent');
    expect(row.attempts).toBe(2);
    const calls = events();
    expect(calls).toHaveLength(2);
    expect(calls[1].body).toEqual(calls[0].body);
  });

  test('cinco errores temporales y se rinde', async () => {
    await enable(a);
    const { sale } = await adSale(a);
    provider.meta = metaError(500, { code: 2 });
    await ready(sale);
    for (let i = 0; i < 5; i++) {
      await retryNow(sale);
      await run();
    }
    const row = await rowOf(sale.transitionId);
    expect([row.status, row.reason]).toEqual(['failed', 'retries_exhausted']);
    expect(events()).toHaveLength(5);
    await retryNow(sale);
    await run();
    expect(events()).toHaveLength(5);
  });

  test('sin respuesta: queda sin confirmar y no se repite sola', async () => {
    await enable(a);
    const { sale } = await adSale(a);
    provider.meta = (call) =>
      call.url.endsWith('/events')
        ? Promise.reject(new TypeError('fetch failed'))
        : undefined;
    await ready(sale);
    await run();
    const row = await rowOf(sale.transitionId);
    expect([row.status, row.reason]).toEqual(['unknown', 'no_response']);
    await retryNow(sale);
    await run();
    await run();
    expect(events()).toHaveLength(1);
    const notices = await must(
      admin
        .from('notifications')
        .select('type')
        .eq('account_id', a.accountId)
        .eq('type', 'conversion_failed')
    );
    expect(notices.length).toBeGreaterThan(0);
  });

  test('si no se llegó a conectar, se reintenta', async () => {
    await enable(a);
    const { sale } = await adSale(a);
    provider.meta = (call) =>
      call.url.endsWith('/events')
        ? Promise.reject(
            Object.assign(new TypeError('fetch failed'), {
              cause: { code: 'ECONNREFUSED' },
            })
          )
        : undefined;
    await ready(sale);
    await run();
    const row = await rowOf(sale.transitionId);
    expect(row.status).toBe('pending');
    expect(row.attempts).toBe(1);
  });
});

describe('configuración', () => {
  test('un token ilegible no molesta a una venta sin anuncio', async () => {
    await enable(a, { access_token_encrypted: 'no:es:valido' });
    const plain = await sell(a);
    const { sale: withAd } = await adSale(a);
    await run();
    await due(plain);
    await due(withAd);
    await run();
    const noAd = await rowOf(plain.transitionId);
    expect([noAd.status, noAd.reason]).toEqual(['skipped', 'no_ad']);
    const row = await rowOf(withAd.transitionId);
    expect([row.status, row.reason, row.detail]).toEqual([
      'failed',
      'not_configured',
      'token_unreadable',
    ]);
    expect(events()).toHaveLength(0);
  });

  test('el token propio se usa antes que el de WhatsApp', async () => {
    await enable(a, { access_token_encrypted: encrypt('token-propio') });
    const { sale } = await adSale(a);
    await ready(sale);
    const spy = vi.spyOn(globalThis, 'fetch');
    await run();
    const call = spy.mock.calls.find(([input]) =>
      String(input).endsWith('/events')
    );
    expect(call).toBeDefined();
    const headers = new Headers((call![1] as RequestInit).headers);
    expect(headers.get('Authorization')).toBe('Bearer token-propio');
    expect((await rowOf(sale.transitionId)).status).toBe('sent');
  });

  test('con código de prueba', async () => {
    await enable(a, { test_event_code: 'TEST1' });
    const { sale } = await adSale(a);
    await ready(sale);
    await run();
    expect(events()[0].body.test_event_code).toBe('TEST1');
    expect((await rowOf(sale.transitionId)).test_event).toBe(true);
  });
});

describe('cliente potencial calificado', () => {
  async function quoting(
    company: Company,
    contactId: string,
    expectedDeal: string | null = null
  ) {
    await must(
      admin.rpc('deal_set_quoting', {
        p_account: company.accountId,
        p_actor: company.ownerId,
        p_contact: contactId,
        p_expected_deal: expectedDeal,
      })
    );
  }

  test('sale con su propio nombre y sin importe', async () => {
    await enable(a, {
      qualified_lead_enabled: true,
      qualified_lead_enabled_at: ago(MINUTE),
    });
    const chat = await newChat(a);
    await adTouch(a, chat, 1, 'clic-sintetico-0002');
    await quoting(a, chat.contactId);
    await run();
    await must(
      admin
        .from('conversion_events')
        .update({ next_attempt_at: ago(MINUTE) })
        .eq('account_id', a.accountId)
        .select('id')
    );
    await run();
    expect(events()).toHaveLength(1);
    const event = events()[0].body.data[0];
    expect(event.event_name).toBe('QualifiedLead');
    expect(event.event_id).toMatch(/-qualified$/);
    expect(event.custom_data).toBeUndefined();
  });

  test('no sale después de la compra', async () => {
    await enable(a, {
      qualified_lead_enabled: true,
      qualified_lead_enabled_at: ago(MINUTE),
    });
    const chat = await newChat(a);
    await adTouch(a, chat, 1, 'clic-sintetico-0003');
    const sale = await sell(a, 150.5, chat);
    await ready(sale);
    await run();
    expect((await rowOf(sale.transitionId)).status).toBe('sent');

    await must(
      admin.rpc('deal_reopen', {
        p_account: a.accountId,
        p_actor: a.ownerId,
        p_request: crypto.randomUUID(),
        p_deal: sale.dealId,
      })
    );
    await quoting(a, chat.contactId, sale.dealId);
    await run();
    const lead = (await rowsOf(a.accountId)).find(
      (r) => r.event_name === 'QualifiedLead'
    );
    expect(lead).toBeDefined();
    await must(
      admin
        .from('conversion_events')
        .update({ next_attempt_at: ago(MINUTE) })
        .eq('id', lead!.id)
        .select('id')
    );
    await run();
    const after = (await rowsOf(a.accountId)).find(
      (r) => r.event_name === 'QualifiedLead'
    );
    expect([after?.status, after?.reason]).toEqual([
      'skipped',
      'after_purchase',
    ]);
    expect(events()).toHaveLength(1);
  });
});

describe('varias ventas y varias empresas', () => {
  test('recompra por otro anuncio: negocio y evento nuevos', async () => {
    await enable(a);
    const chat = await newChat(a);
    await adTouch(a, chat, 3, 'clic-1');
    const first = await sell(a, 150.5, chat);
    await ready(first);
    await run();
    await adTouch(
      a,
      chat,
      0,
      'clic-2',
      new Date(Date.now() - SECOND).toISOString()
    );
    const second = await sell(a, 90, chat, true);
    await ready(second);
    await run();
    const calls = events();
    expect(calls).toHaveLength(2);
    expect(calls[1].body.data[0].event_id).not.toBe(
      calls[0].body.data[0].event_id
    );
    expect(calls[1].body.data[0].user_data.ctwa_clid).toBe('clic-2');
    expect((await rowOf(second.transitionId)).is_new_customer).toBe(false);
  });

  test('cada empresa envía con lo suyo', async () => {
    await enable(a);
    await enable(b, { dataset_id: '900000000000002' });
    await must(
      admin
        .from('whatsapp_config')
        .update({ waba_id: '100000000000002' })
        .eq('account_id', b.accountId)
        .select('account_id')
    );
    const { sale: saleA } = await adSale(a);
    const { sale: saleB } = await adSale(b);
    await run();
    await due(saleA);
    await due(saleB);
    await run();
    const calls = events();
    expect(calls).toHaveLength(2);
    const byDataset = (id: string) =>
      calls.find((c) => c.url.includes(`/${id}/events`));
    expect(
      byDataset('900000000000001')?.body.data[0].user_data
        .whatsapp_business_account_id
    ).toBe('100000000000001');
    expect(
      byDataset('900000000000002')?.body.data[0].user_data
        .whatsapp_business_account_id
    ).toBe('100000000000002');
    const touchesA = await must(
      admin
        .from('attribution_events')
        .select('id')
        .eq('account_id', a.accountId)
    );
    const rowB = await rowOf(saleB.transitionId);
    expect(touchesA.map((t) => t.id)).not.toContain(rowB.attribution_event_id);
  });

  test('un fallo de la base en una fila no detiene las demás', async () => {
    await enable(a);
    const one = (await adSale(a)).sale;
    const two = (await adSale(a)).sale;
    await run();
    await due(one);
    await due(two);
    let failed = false;
    provider.dbFail = (url) => {
      if (url.includes('/rpc/conversion_mark_dispatched') && !failed) {
        failed = true;
        return true;
      }
      return false;
    };
    const result = await run();
    expect(result.failed).toBe(1);
    const rows = await rowsOf(a.accountId);
    expect(rows.filter((r) => r.status === 'sent')).toHaveLength(1);
    const stuck = rows.find((r) => r.status === 'sending');
    expect(stuck).toBeDefined();
    expect(stuck?.dispatched_at).toBeNull();
    await must(
      admin
        .from('conversion_events')
        .update({ lease_until: ago(MINUTE) })
        .eq('id', stuck!.id)
        .select('id')
    );
    await run();
    expect((await rowsOf(a.accountId)).every((r) => r.status === 'sent')).toBe(
      true
    );
  });
});

describe('lo que no viaja', () => {
  test('no viaja ningún dato del contacto', async () => {
    await enable(a, { test_event_code: 'TEST1' });
    const { chat, sale } = await adSale(a);
    await ready(sale);
    await run();
    const deal = await must(
      admin.from('deals').select('title').eq('id', sale.dealId).single()
    );
    expect(events().length).toBeGreaterThan(0);
    for (const call of provider.calls) {
      const text = JSON.stringify(call.body);
      expect(text).not.toContain(chat.phone);
      expect(text).not.toContain('Cliente sintético');
      if (deal.title) expect(text).not.toContain(deal.title);
      expect(call.url).not.toContain('access_token');
    }
  });

  test('la pasada sin trabajo no llama a Meta', async () => {
    const result = await run();
    expect(result.processed).toBe(0);
    expect(result.failed).toBe(0);
    expect(result.oldestPendingAt).toBeNull();
    expect(provider.calls).toHaveLength(0);
  });

  test('con el envío apagado en todas las empresas, ninguna petición', async () => {
    await sell(a);
    const result = await run();
    expect(result.processed).toBe(0);
    expect(provider.calls).toHaveLength(0);
  });
});
