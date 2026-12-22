// Registro de envíos a anuncios, reintento y estado en el negocio, sobre la base real.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  ago,
  ahead,
  cleanCompany,
  DAY,
  enable,
  MINUTE,
  rowOf,
  sell as close,
  withPipeline,
  type Sale,
} from '@/lib/conversions/db-fixtures';
import {
  admin,
  createCompany,
  dropCompany,
  must,
  type Company,
} from '@/test/db/harness';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => session.client,
}));
const events = await import('./events/route');
const retry = await import('./events/[id]/retry/route');
const dealEvents = await import('../deals/[id]/conversions/route');

let a: Company;
let b: Company;

const as = (company: Company, role: keyof Company['members'] = 'owner') => {
  session.client = company.members[role].client;
};
const list = (query = '', company = a) => {
  as(company);
  return events.GET(
    new Request(`http://localhost/api/conversions/events${query}`)
  );
};
const retryOf = (id: string, company = a) => {
  as(company);
  return retry.POST(
    new Request(`http://localhost/api/conversions/events/${id}/retry`, {
      method: 'POST',
    }),
    { params: Promise.resolve({ id }) }
  );
};
const ofDeal = (
  id: string,
  company = a,
  role: keyof Company['members'] = 'viewer'
) => {
  as(company, role);
  return dealEvents.GET(
    new Request(`http://localhost/api/deals/${id}/conversions`),
    { params: Promise.resolve({ id }) }
  );
};

/** Una venta con su envío ya anotado, como lo deja la tarea de cada minuto. */
async function sell(company: Company) {
  const sale = await close(company);
  const noted = await must(
    admin.rpc('meta_conversion_enqueue', { p_deal: sale.dealId })
  );
  expect(noted).toBe(1);
  return sale;
}

/** Deja la fila de la venta como fallida, dentro de plazo salvo que se diga otra cosa. */
async function fail(sale: Sale, extra: Record<string, unknown> = {}) {
  await must(
    admin
      .from('conversion_events')
      .update({
        status: 'failed',
        reason: 'rejected',
        finished_at: new Date().toISOString(),
        deadline_at: ahead(5 * DAY),
        ...extra,
      })
      .eq('transition_id', sale.transitionId)
      .select('id')
  );
  return (await rowOf(sale.transitionId)).id;
}

beforeAll(async () => {
  a = await createCompany('cev-a');
  b = await createCompany('cev-b');
  await withPipeline(a);
  await withPipeline(b);
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(async () => {
  await cleanCompany(a);
  await cleanCompany(b);
  await enable(a);
  await enable(b);
});

describe('GET /api/conversions/events', () => {
  it('el registro sale del más nuevo al más antiguo y solo el de la empresa', async () => {
    const first = await sell(a);
    const second = await sell(a);
    const third = await sell(a);
    await sell(b);
    const { events: rows } = await (await list()).json();
    expect(rows).toHaveLength(3);
    const ids = [third, second, first].map((s) => s.dealId);
    expect(rows.map((r: { deal_id: string }) => r.deal_id)).toEqual(ids);
    expect(rows[0]).toHaveProperty('deal_title');
    expect(rows[0]).toHaveProperty('ad_headline');
    expect(rows[0]).not.toHaveProperty('deal');
    expect(rows[0]).not.toHaveProperty('ad');
  });

  it('filtra por estado y por evento', async () => {
    const one = await sell(a);
    await sell(a);
    await fail(one);
    const failed = await (await list('?status=failed')).json();
    expect(failed.events).toHaveLength(1);
    const lead = await (await list('?event=QualifiedLead')).json();
    expect(lead.events).toHaveLength(0);
    const purchase = await (await list('?event=Purchase')).json();
    expect(purchase.events).toHaveLength(2);
  });

  it('un filtro que no existe se rechaza', async () => {
    expect((await list('?status=otro')).status).toBe(400);
    expect((await list('?event=otro')).status).toBe(400);
    expect((await list('?cursor=basura')).status).toBe(400);
  });

  it('pagina sin repetir ni saltar', async () => {
    for (let i = 0; i < 5; i++) await sell(a);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 3; page++) {
      const query: string = `?limit=2${cursor ? `&cursor=${cursor}` : ''}`;
      const body = await (await list(query)).json();
      seen.push(...body.events.map((r: { id: string }) => r.id));
      cursor = body.next_cursor;
    }
    expect(new Set(seen).size).toBe(5);
    expect(cursor).toBeNull();
  });

  it('dice cuáles se pueden reintentar', async () => {
    const inTime = await sell(a);
    const late = await sell(a);
    const skipped = await sell(a);
    await fail(inTime);
    await fail(late, { deadline_at: ago(MINUTE) });
    const { events: rows } = await (await list()).json();
    const flag = (s: Sale) =>
      rows.find((r: { deal_id: string }) => r.deal_id === s.dealId).can_retry;
    expect(flag(inTime)).toBe(true);
    expect(flag(late)).toBe(false);
    expect(flag(skipped)).toBe(false);
  });

  it('quien no es propietario no lo ve', async () => {
    as(a, 'admin');
    const response = await events.GET(
      new Request('http://localhost/api/conversions/events')
    );
    expect(response.status).toBe(403);
  });
});

describe('POST /api/conversions/events/[id]/retry', () => {
  it('reintentar devuelve la fila a la cola', async () => {
    const sale = await sell(a);
    const id = await fail(sale);
    expect((await retryOf(id)).status).toBe(200);
    const row = await must(
      admin.from('conversion_events').select('*').eq('id', id).single()
    );
    expect(row.status).toBe('pending');
    expect(row.retried_by).toBe(a.ownerId);
  });

  it('no se reintenta lo que no toca', async () => {
    const pending = await sell(a);
    const pendingId = (await rowOf(pending.transitionId)).id;
    const notRetryable = await retryOf(pendingId);
    expect(notRetryable.status).toBe(409);
    expect((await notRetryable.json()).code).toBe('not_retryable');

    const old = await sell(a);
    const oldId = await fail(old, { deadline_at: ago(MINUTE) });
    const expired = await retryOf(oldId);
    expect(expired.status).toBe(409);
    expect((await expired.json()).code).toBe('expired');

    const twice = await sell(a);
    const twiceId = await fail(twice);
    const other = await sell(a);
    const otherRow = await rowOf(other.transitionId);
    await must(
      admin
        .from('conversion_events')
        .update({
          status: 'sent',
          reason: null,
          sent_at: new Date().toISOString(),
          finished_at: new Date().toISOString(),
          event_id: (await rowOf(twice.transitionId)).event_id,
        })
        .eq('id', otherRow.id)
        .select('id')
    );
    const already = await retryOf(twiceId);
    expect(already.status).toBe(409);
    expect((await already.json()).code).toBe('already_sent');
  });

  it('un envío de otra empresa no existe', async () => {
    const sale = await sell(b);
    const id = await fail(sale);
    expect((await retryOf(id)).status).toBe(404);
    expect((await rowOf(sale.transitionId)).status).toBe('failed');
    expect((await retryOf('no-es-un-id')).status).toBe(404);
  });
});

describe('GET /api/deals/[id]/conversions', () => {
  it('el estado de un negocio lo ve quien ve negocios', async () => {
    const sale = await sell(a);
    const response = await ofDeal(sale.dealId);
    expect(response.status).toBe(200);
    const { events: rows } = await response.json();
    expect(rows).toHaveLength(1);
    for (const key of [
      'request_body',
      'response_body',
      'error_code',
      'provider_trace',
    ])
      expect(rows[0]).not.toHaveProperty(key);
  });

  it('un negocio de otra empresa no existe', async () => {
    const sale = await sell(b);
    expect((await ofDeal(sale.dealId)).status).toBe(404);
    expect((await ofDeal('no-es-un-id')).status).toBe(404);
  });
});
