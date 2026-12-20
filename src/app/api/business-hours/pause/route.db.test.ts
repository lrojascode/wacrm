// Cierre temporal: solo propietario y administrador lo ponen o lo quitan, solo
// en su empresa, y mientras dura el aviso dice cuándo se vuelve a abrir.
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import {
  admin,
  createCompany,
  dropCompany,
  inboundPayload,
  must,
  provider,
  textMessage,
  type Company,
} from '@/test/db/harness';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => session.client,
}));
vi.mock('@/lib/webhooks/deliver', () => ({
  dispatchWebhookEvent: async () => {},
}));

const { PUT } = await import('./route');
const { processWebhook } = await import('@/lib/whatsapp/webhook-processing');

const ALWAYS = Object.fromEntries(
  ['1', '2', '3', '4', '5', '6', '7'].map((day) => [
    day,
    [{ from: '00:00', to: '24:00' }],
  ])
);
const DAY = 86_400_000;

let a: Company;
let b: Company;
let empty: Company;
beforeAll(async () => {
  a = await createCompany('pausa-a');
  b = await createCompany('pausa-b');
  empty = await createCompany('pausa-sin');
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
  await dropCompany(empty);
});

const store = (company: Company) =>
  must(
    admin
      .from('business_hours')
      .upsert(
        {
          account_id: company.accountId,
          schedule: ALWAYS,
          away_enabled: true,
          away_message: 'Volvemos {{proxima_apertura}}.',
          closed_from: null,
          closed_until: null,
        },
        { onConflict: 'account_id' }
      )
      .select('account_id')
  );
const row = (company: Company) =>
  admin
    .from('business_hours')
    .select('closed_from, closed_until, schedule, away_message')
    .eq('account_id', company.accountId)
    .maybeSingle()
    .then(({ data }) => data);
const put = (company: Company, role: string, body: unknown) => {
  session.client = company.members[role as keyof Company['members']].client;
  return PUT(
    new Request('http://localhost/api/business-hours/pause', {
      method: 'PUT',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  );
};

beforeEach(async () => {
  provider.reset();
  await store(a);
  await store(b);
});

test.each(['owner', 'admin'])('%s cierra hasta una fecha', async (role) => {
  const until = new Date(Date.now() + 2 * DAY).toISOString();
  const response = await put(a, role, { until });
  expect(response.status).toBe(200);
  const saved = await row(a);
  expect(Date.now() - Date.parse(saved!.closed_from!)).toBeLessThan(60_000);
  expect(Date.parse(saved!.closed_until!)).toBe(Date.parse(until));
  expect((await response.json()).pause).not.toBeNull();
});

test.each(['supervisor', 'agent', 'viewer'])('%s no puede', async (role) => {
  const response = await put(a, role, {
    until: new Date(Date.now() + DAY).toISOString(),
  });
  expect(response.status).toBe(403);
  expect((await row(a))!.closed_until).toBeNull();
});

test('reabrir borra el cierre', async () => {
  await put(a, 'owner', { until: new Date(Date.now() + DAY).toISOString() });
  const response = await put(a, 'owner', { until: null });
  expect(response.status).toBe(200);
  expect((await response.json()).pause).toBeNull();
  const saved = await row(a);
  expect([saved!.closed_from, saved!.closed_until]).toEqual([null, null]);
});

test('reabrir sin horario guardado no falla ni crea nada', async () => {
  const response = await put(empty, 'owner', { until: null });
  expect(response.status).toBe(200);
  expect(await row(empty)).toBeNull();
});

test('cerrar sin horario guardado pide guardarlo antes', async () => {
  const response = await put(empty, 'owner', {
    until: new Date(Date.now() + DAY).toISOString(),
  });
  expect(response.status).toBe(409);
  expect((await response.json()).code).toBe('not_configured');
  expect(await row(empty)).toBeNull();
});

test.each([
  ['un texto que no es fecha', { until: 'mañana' }, 'invalid_until'],
  [
    'una fecha pasada',
    { until: new Date(Date.now() - 3_600_000).toISOString() },
    'invalid_until',
  ],
  [
    'menos de un minuto',
    { until: new Date(Date.now() + 30_000).toISOString() },
    'invalid_until',
  ],
  [
    'más de 60 días',
    { until: new Date(Date.now() + 61 * DAY).toISOString() },
    'invalid_until',
  ],
  ['sin fecha', {}, 'invalid_body'],
  ['un número', { until: 5 }, 'invalid_body'],
])('rechaza %s', async (_name, body, code) => {
  const response = await put(a, 'owner', body);
  expect(response.status).toBe(400);
  expect((await response.json()).code).toBe(code);
  expect((await row(a))!.closed_until).toBeNull();
});

test('solo cambia su empresa', async () => {
  await put(a, 'owner', { until: new Date(Date.now() + DAY).toISOString() });
  expect((await row(b))!.closed_until).toBeNull();
});

test('durante el cierre temporal, un cliente recibe el aviso con la fecha de vuelta', async () => {
  vi.stubEnv('NEXT_PUBLIC_APP_LOCALE', 'es');
  try {
    await put(a, 'owner', {
      until: new Date(Date.now() + 2 * DAY).toISOString(),
    });
    const first = `+5198${String(Date.now()).slice(-7)}`;
    await processWebhook(
      inboundPayload(a, textMessage(first, 'hola')) as never
    );
    const [notice] = provider
      .sentTo(first)
      .map((body) => body.text?.body as string);
    expect(notice).toMatch(/^Volvemos (el |mañana)/);
    expect(notice).not.toBe('Volvemos pronto.');

    await put(a, 'owner', { until: null });
    const second = `+5197${String(Date.now()).slice(-7)}`;
    await processWebhook(
      inboundPayload(a, textMessage(second, 'hola')) as never
    );
    expect(provider.sentTo(second)).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
  }
});
