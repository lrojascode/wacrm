// Rutas del análisis de pérdidas con IA, llamadas de verdad con la sesión de
// cada rol. El acceso (401, 403, 404 ajeno, 400 mal formado) lo recorre además
// `route-access.db.test.ts`; aquí está lo propio: qué ve cada rol, la
// estimación, los ajustes y el ciclo de un análisis.
import { randomUUID } from 'node:crypto';

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from 'vitest';

import { encrypt } from '@/lib/whatsapp/encryption';
import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  must,
  type Company,
  type Role,
} from '@/test/db/harness';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => session.client,
}));
// El empuje de después de responder no corre: el trabajo queda en la cola.
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: vi.fn(),
}));

import { DELETE as stopRun, GET as getRun } from './[id]/route';
import { GET as getStatus, POST as startRun } from './route';
import { PUT as putSettings } from './settings/route';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

let a: Company;
let b: Company;
let pipelineA: string;
let stageLostA: string;
let pipelineB: string;

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function createPipeline(company: Company) {
  const id = (
    await must(
      admin
        .from('pipelines')
        .insert({
          account_id: company.accountId,
          user_id: company.ownerId,
          name: 'Ventas',
        })
        .select('id')
        .single()
    )
  ).id as string;
  const lost = (
    await must(
      admin
        .from('pipeline_stages')
        .insert({ pipeline_id: id, name: 'Perdido', position: 0, role: 'lost' })
        .select('id')
        .single()
    )
  ).id as string;
  return { id, lost };
}

/** Un negocio perdido con chat de tres mensajes, cerrado hace 5 minutos. */
async function lostChat() {
  const chat = await createChat(a);
  const at = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000).toISOString();
  await must(
    admin
      .from('messages')
      .insert(
        (
          [
            ['customer', 'Hola, ¿cuánto cuesta?', 50],
            ['agent', 'Cuesta cien.', 45],
            ['customer', 'Está muy caro', 40],
          ] as const
        ).map(([sender_type, content_text, minutes]) => ({
          conversation_id: chat.conversationId,
          sender_type,
          content_type: 'text',
          content_text,
          created_at: at(minutes),
        }))
      )
      .select('id')
  );
  await must(
    admin
      .from('deals')
      .insert({
        account_id: a.accountId,
        user_id: a.ownerId,
        pipeline_id: pipelineA,
        stage_id: stageLostA,
        contact_id: chat.contactId,
        title: 'Negocio sintético',
        value: 0,
        currency: 'PEN',
        status: 'lost',
        closed_at: at(5),
      })
      .select('id')
  );
  return chat;
}

const aiConfig = (active = true) =>
  must(
    admin
      .from('ai_configs')
      .upsert(
        {
          account_id: a.accountId,
          provider: 'openai',
          model: 'm',
          api_key: encrypt('k'),
          is_active: active,
        },
        { onConflict: 'account_id' }
      )
      .select('account_id')
  );

beforeAll(async () => {
  a = await createCompany('analisis-rutas-a');
  b = await createCompany('analisis-rutas-b');
  for (const company of [a, b]) {
    await must(
      admin
        .from('accounts')
        .update({ timezone: 'America/Lima' })
        .eq('id', company.accountId)
        .select('id')
    );
  }
  const pa = await createPipeline(a);
  pipelineA = pa.id;
  stageLostA = pa.lost;
  pipelineB = (await createPipeline(b)).id;
}, 120_000);

afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await aiConfig();
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const company of [a, b]) {
    const account = company.accountId;
    await admin.from('loss_analysis_runs').delete().eq('account_id', account);
    await admin
      .from('loss_analysis_settings')
      .delete()
      .eq('account_id', account);
    await admin
      .from('background_jobs')
      .delete()
      .eq('account_id', account)
      .like('kind', 'loss.analysis%');
  }
  await admin.from('deals').delete().eq('account_id', a.accountId);
  await admin.from('contacts').delete().eq('account_id', a.accountId);
  await admin
    .from('workspace_role_permissions')
    .delete()
    .eq('account_id', a.accountId);
});

async function call(
  handler: unknown,
  role: Role,
  {
    query = '',
    body,
    id,
    company = a,
  }: { query?: string; body?: unknown; id?: string; company?: Company } = {}
) {
  session.client = company.members[role].client;
  const init: RequestInit = body
    ? {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }
    : {};
  const request = new Request(
    `http://localhost/api/reports/losses/analysis${query}`,
    init
  );
  const response = await (
    handler as (r: Request, c?: unknown) => Promise<Response>
  )(request, id ? { params: Promise.resolve({ id }) } : undefined);
  const text = await response.text();
  let json: Json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Sin cuerpo.
  }
  return { status: response.status, text, json };
}

const settingsBody = (extra: Record<string, unknown> = {}) => ({
  enabled: true,
  weekly_enabled: false,
  sample_size: 60,
  token_budget: 300000,
  ...extra,
});
const turnOn = async () => {
  const { status } = await call(putSettings, 'admin', {
    body: settingsBody(),
  });
  expect(status).toBe(200);
};
const startBody = (extra: Record<string, unknown> = {}) => ({
  request_id: randomUUID(),
  from: day(-1),
  to: day(1),
  ...extra,
});

test('un vendedor no ve el análisis', async () => {
  const { status } = await call(getStatus, 'agent');
  expect(status).toBe(403);
});

test('apagado lo dice y no estima', async () => {
  const { status, json } = await call(getStatus, 'supervisor');
  expect(status).toBe(200);
  expect(json.settings.enabled).toBe(false);
  expect(json.estimate).toBeNull();
  expect(json.can_manage).toBe(false);
});

test('encendido y con IA, estima', async () => {
  const chat = await lostChat();
  await turnOn();
  const { status, json, text } = await call(getStatus, 'supervisor');
  expect(status).toBe(200);
  expect(json.ai).toBe('ready');
  expect(json.estimate.sample).toBe(1);
  expect(json.estimate.tokens).toBeGreaterThan(0);
  expect(json).not.toHaveProperty('items');
  expect(json.estimate).not.toHaveProperty('items');
  expect(text).not.toContain(chat.conversationId);
});

test('sin clave lo dice', async () => {
  await lostChat();
  await turnOn();
  await must(
    admin
      .from('ai_configs')
      .delete()
      .eq('account_id', a.accountId)
      .select('account_id')
  );
  const { json } = await call(getStatus, 'supervisor');
  expect(json.ai).toBe('missing_key');
  expect(json.estimate).toBeNull();
});

test('un periodo largo no se estima', async () => {
  await turnOn();
  const { status, json } = await call(getStatus, 'supervisor', {
    query: `?from=${day(-120)}&to=${day(0)}`,
  });
  expect(status).toBe(200);
  expect(json.period_too_long).toBe(true);
  expect(json.estimate).toBeNull();
});

test('solo un administrador cambia los ajustes', async () => {
  expect(
    (await call(putSettings, 'supervisor', { body: settingsBody() })).status
  ).toBe(403);
  for (const body of [
    settingsBody({ sample_size: 5 }),
    settingsBody({ token_budget: 10 }),
    { enabled: true, weekly_enabled: false, sample_size: 60 },
  ]) {
    const { status, json } = await call(putSettings, 'admin', { body });
    expect(status).toBe(400);
    expect(json.code).toBe('invalid_request');
  }
  const { status, json } = await call(putSettings, 'admin', {
    body: settingsBody(),
  });
  expect(status).toBe(200);
  expect(json.enabled).toBe(true);
  const rows = await must(
    admin
      .from('audit_log')
      .select('action')
      .eq('account_id', a.accountId)
      .like('action', 'loss_analysis.%')
  );
  expect(rows.length).toBeGreaterThan(0);
});

test('el semanal no queda encendido con el análisis apagado', async () => {
  const { json } = await call(putSettings, 'admin', {
    body: settingsBody({ enabled: false, weekly_enabled: true }),
  });
  expect(json.weekly_enabled).toBe(false);
  const saved = await must(
    admin
      .from('loss_analysis_settings')
      .select('weekly_enabled')
      .eq('account_id', a.accountId)
      .single()
  );
  expect(saved.weekly_enabled).toBe(false);
});

test('solo un administrador lanza', async () => {
  await lostChat();
  await turnOn();
  expect(
    (await call(startRun, 'supervisor', { body: startBody() })).status
  ).toBe(403);
  const { status, json } = await call(startRun, 'admin', { body: startBody() });
  expect(status).toBe(201);
  expect(json.run.status).toBe('queued');
  const jobs = await must(
    admin
      .from('background_jobs')
      .select('id')
      .eq('account_id', a.accountId)
      .eq('kind', 'loss.analysis')
  );
  expect(jobs.length).toBeGreaterThan(0);
});

test('lanzar dos veces con la misma petición es uno', async () => {
  await lostChat();
  await turnOn();
  const body = startBody();
  const first = await call(startRun, 'admin', { body });
  const second = await call(startRun, 'admin', { body });
  expect(first.status).toBe(201);
  expect(second.status).toBe(201);
  expect(second.json.run.id).toBe(first.json.run.id);
});

test('con otro en marcha', async () => {
  await lostChat();
  await turnOn();
  const first = await call(startRun, 'admin', { body: startBody() });
  const second = await call(startRun, 'admin', { body: startBody() });
  expect(second.status).toBe(409);
  expect(second.json.code).toBe('already_running');
  expect(second.json.run_id).toBe(first.json.run.id);
});

test('sin nada que leer', async () => {
  await turnOn();
  const { status, json } = await call(startRun, 'admin', { body: startBody() });
  expect(status).toBe(409);
  expect(json.code).toBe('nothing_to_read');
});

test('un periodo que no vale no empieza', async () => {
  await turnOn();
  for (const body of [
    startBody({ from: day(-100), to: day(0) }),
    startBody({ from: undefined }),
    startBody({ request_id: 'no-es-uuid' }),
    startBody({ pipeline_id: 'no-es-uuid' }),
  ]) {
    expect((await call(startRun, 'admin', { body })).status).toBe(400);
  }
});

test('el embudo de otra empresa no existe', async () => {
  await turnOn();
  const { status, json } = await call(startRun, 'admin', {
    body: startBody({ pipeline_id: pipelineB }),
  });
  expect(status).toBe(404);
  expect(json.code).toBe('pipeline_not_found');
});

test('leer y detener uno propio', async () => {
  await lostChat();
  await turnOn();
  const started = await call(startRun, 'admin', { body: startBody() });
  const id = started.json.run.id as string;

  const read = await call(getRun, 'supervisor', { id });
  expect(read.status).toBe(200);
  expect(read.json.run.id).toBe(id);

  const stopped = await call(stopRun, 'admin', { id });
  expect(stopped.status).toBe(200);
  expect(stopped.json.run.status).toBe('stopped');
  const again = await call(stopRun, 'admin', { id });
  expect(again.status).toBe(200);
  expect(again.json.run.status).toBe('stopped');
});

test('uno de otra empresa no existe', async () => {
  const foreign = (
    await must(
      admin
        .from('loss_analysis_runs')
        .insert({
          account_id: b.accountId,
          request_id: randomUUID(),
          period_from: '2026-01-01',
          period_to: '2026-01-07',
          token_budget: 300000,
          status: 'done',
        })
        .select('id')
        .single()
    )
  ).id as string;
  expect((await call(getRun, 'supervisor', { id: foreign })).status).toBe(404);
  expect((await call(stopRun, 'admin', { id: foreign })).status).toBe(404);
});
