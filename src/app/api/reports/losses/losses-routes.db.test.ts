// Rutas del informe de pérdidas, llamadas de verdad con la sesión de cada rol.
// El acceso (401, 403, 404 ajeno, 400 mal formado) lo recorre además
// `route-access.db.test.ts`; aquí está lo propio del informe: el alcance de
// cada rol, los filtros, la lista y el CSV.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from 'vitest';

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
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: vi.fn(),
}));

import { GET as getReport } from './route';
import { GET as getDeals } from './deals/route';
import { GET as getExport } from './export/route';

let a: Company;
let b: Company;
let pipelineA: string;
let pipelineB: string;
let stageLost: string;
let stageWon: string;
let reasonPrice: string;
let agentProfile: string;
let supervisorProfile: string;
let profileOfB: string;
let supervisorName: string;
let chatPhone: string;
let chatConversation: string;
let lostTotal = 0;
let lostByAgent = 0;
let lostWithoutOwner = 0;

const TODAY_ISO = new Date().toISOString();

async function profile(userId: string) {
  return await must(
    admin
      .from('profiles')
      .select('id, full_name')
      .eq('user_id', userId)
      .single()
  );
}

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
  const stages = {} as Record<'won' | 'lost', string>;
  for (const [position, role] of (['won', 'lost'] as const).entries()) {
    stages[role] = (
      await must(
        admin
          .from('pipeline_stages')
          .insert({
            pipeline_id: id,
            name: role === 'won' ? 'Ganado' : 'Perdido',
            position,
            role,
          })
          .select('id')
          .single()
      )
    ).id as string;
  }
  return { id, stages };
}

async function deal(fields: Record<string, unknown>) {
  return (
    await must(
      admin
        .from('deals')
        .insert({
          account_id: a.accountId,
          user_id: a.ownerId,
          pipeline_id: pipelineA,
          stage_id: stageLost,
          title: 'Negocio sintético',
          value: 100,
          currency: 'PEN',
          status: 'lost',
          closed_at: TODAY_ISO,
          ...fields,
        })
        .select('id')
        .single()
    )
  ).id as string;
}

beforeAll(async () => {
  a = await createCompany('perdidas-rutas-a');
  b = await createCompany('perdidas-rutas-b');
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
  stageLost = pa.stages.lost;
  stageWon = pa.stages.won;
  pipelineB = (await createPipeline(b)).id;
  reasonPrice = (
    await must(
      admin
        .from('deal_loss_reasons')
        .insert({ account_id: a.accountId, label: 'Precio' })
        .select('id')
        .single()
    )
  ).id as string;

  agentProfile = (await profile(a.members.agent.userId)).id as string;
  await must(
    admin
      .from('profiles')
      .update({ full_name: 'Supervisora sintética' })
      .eq('user_id', a.members.supervisor.userId)
      .select('id')
  );
  const supervisor = await profile(a.members.supervisor.userId);
  supervisorProfile = supervisor.id as string;
  supervisorName = (supervisor.full_name as string | null) ?? '';
  profileOfB = (await profile(b.members.agent.userId)).id as string;

  // La vendedora: tres perdidos (uno con contacto, chat y título de fórmula) y un ganado.
  const chat = await createChat(a);
  chatPhone = chat.phone;
  chatConversation = chat.conversationId;
  await deal({
    title: '=1+1',
    assigned_to: agentProfile,
    contact_id: chat.contactId,
    lost_reason_id: reasonPrice,
  });
  await deal({ assigned_to: agentProfile, lost_reason_id: reasonPrice });
  await deal({ assigned_to: agentProfile });
  await deal({ assigned_to: agentProfile, status: 'won', stage_id: stageWon });
  // La supervisora: dos perdidos y un ganado.
  await deal({ assigned_to: supervisorProfile, lost_reason_id: reasonPrice });
  await deal({ assigned_to: supervisorProfile });
  await deal({
    assigned_to: supervisorProfile,
    status: 'won',
    stage_id: stageWon,
  });
  // Sin asignar: dos perdidos.
  await deal({});
  await deal({});
  lostTotal = 7;
  lostByAgent = 3;
  lostWithoutOwner = 2;
}, 120_000);

afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});

beforeEach(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
});
afterEach(async () => {
  vi.restoreAllMocks();
  await admin
    .from('workspace_role_permissions')
    .delete()
    .eq('account_id', a.accountId);
});

/** Respuesta ya leída: cada caso comprueba solo los campos que le importan. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
type Handler = (request: Request) => Promise<Response>;
async function call(
  handler: Handler,
  path: string,
  query: string,
  role: Role,
  company: Company = a
) {
  session.client = company.members[role].client;
  const response = await handler(
    new Request(`http://localhost/api/reports/losses${path}${query}`)
  );
  const text = await response.text();
  let json: Json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // CSV
  }
  return { response, status: response.status, text, json };
}
const report = (query: string, role: Role) => call(getReport, '', query, role);
const deals = (query: string, role: Role) =>
  call(getDeals, '/deals', query, role);
const exported = (query: string, role: Role) =>
  call(getExport, '/export', query, role);

const withdraw = async (role: Role, permission: string) =>
  must(
    admin
      .from('workspace_role_permissions')
      .insert({ account_id: a.accountId, role, permission, allowed: false })
      .select()
  );

test('sin fechas, los últimos 30 días', async () => {
  const { status, json } = await report('', 'owner');
  expect(status).toBe(200);
  const today = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Lima',
  }).format(new Date());
  expect(json.to).toBe(today);
  const from = new Date(`${today}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 29);
  expect(json.from).toBe(from.toISOString().slice(0, 10));
  expect(json.scope).toBe('team');
  expect(json.min_cases).toBe(10);
  expect(json.current.lost).toBe(lostTotal);
});

test('el equipo ve a todos', async () => {
  const { json } = await report('', 'supervisor');
  expect(json.scope).toBe('team');
  const keys = json.rows.seller.map((r: { key: string }) => r.key);
  expect(keys).toEqual(
    expect.arrayContaining([agentProfile, supervisorProfile, 'none'])
  );
  expect(Object.keys(json.sellers)).toEqual(
    expect.arrayContaining([agentProfile, supervisorProfile])
  );
});

test('una vendedora solo ve lo suyo', async () => {
  const { status, text, json } = await report('', 'agent');
  expect(status).toBe(200);
  expect(json.scope).toBe('own');
  expect(json.current.lost).toBe(lostByAgent);
  expect(json.rows.seller).toBeUndefined();
  expect(Object.keys(json.sellers)).toEqual([agentProfile]);
  expect(supervisorName.length).toBeGreaterThan(0);
  expect(text).not.toContain(supervisorName);
  expect(text).not.toContain(supervisorProfile);
});

test('una vendedora no cambia de vendedor por la URL', async () => {
  const base = (await report('', 'agent')).json.current;
  for (const query of [`?seller=${supervisorProfile}`, '?seller=none']) {
    const { status, json } = await report(query, 'agent');
    expect(status).toBe(200);
    expect(json.current).toEqual(base);
    expect(json.rows.seller).toBeUndefined();
  }
});

test('un lector sin negocios ve el informe vacío', async () => {
  const { status, json } = await report('', 'viewer');
  expect(status).toBe(200);
  expect(json.current.lost).toBe(0);
});

test('el filtro de vendedor del equipo', async () => {
  expect(
    (await report(`?seller=${agentProfile}`, 'owner')).json.current.lost
  ).toBe(lostByAgent);
  expect((await report('?seller=none', 'owner')).json.current.lost).toBe(
    lostWithoutOwner
  );
  const foreign = await report(`?seller=${profileOfB}`, 'owner');
  expect(foreign.status).toBe(404);
  expect(foreign.json.code).toBe('seller_not_found');
  const malformed = await report('?seller=abc', 'owner');
  expect(malformed.status).toBe(400);
  expect(malformed.json.code).toBe('invalid_request');
});

test('un periodo que no vale', async () => {
  for (const query of [
    '?from=2026-01-10&to=2026-01-01',
    '?from=2026-01-01',
    '?from=2025-01-01&to=2026-02-04',
  ]) {
    const { status, json } = await report(query, 'owner');
    expect(status).toBe(400);
    expect(json.code).toBe('invalid_period');
  }
});

test('el embudo de otra empresa no existe', async () => {
  const { status, json } = await report(`?pipeline=${pipelineB}`, 'owner');
  expect(status).toBe(404);
  expect(json.code).toBe('pipeline_not_found');
  expect((await report(`?pipeline=${pipelineA}`, 'owner')).status).toBe(200);
});

test('la lista de una fila', async () => {
  const none = await deals('?dim=reason&key=none', 'owner');
  expect(none.status).toBe(200);
  // Sin motivo: uno de la vendedora, uno de la supervisora y los dos sin dueño.
  expect(none.json.total).toBe(4);
  expect(none.json.rows).toHaveLength(4);
  const price = await deals(`?dim=reason&key=${reasonPrice}&limit=2`, 'owner');
  expect(price.json.total).toBe(3);
  expect(price.json.rows).toHaveLength(2);

  for (const query of [
    '?dim=reason',
    '?key=none',
    '?dim=x&key=y',
    '?limit=0',
    '?limit=101',
    '?offset=-1',
  ]) {
    const { status, json } = await deals(query, 'owner');
    expect(status, query).toBe(400);
    expect(json.code).toBe('invalid_request');
  }
});

test('una vendedora no pide la lista de otra', async () => {
  const refused = await deals(`?dim=seller&key=${supervisorProfile}`, 'agent');
  expect(refused.status).toBe(400);
  expect(refused.json.code).toBe('invalid_request');
  const own = await deals('', 'agent');
  expect(own.json.total).toBe(lostByAgent);
});

test('sin permiso de contactos no viaja el nombre', async () => {
  const before = await deals('?limit=100', 'agent');
  expect(
    before.json.rows.some((r: { contact: string | null }) => r.contact)
  ).toBe(true);
  await withdraw('agent', 'contacts.read');
  const after = await deals('?limit=100', 'agent');
  expect(after.status).toBe(200);
  expect(after.json.rows.length).toBeGreaterThan(0);
  expect(
    after.json.rows.every((r: { contact: string | null }) => r.contact === null)
  ).toBe(true);
});

test('sin permiso de conversaciones no viaja el chat', async () => {
  const before = await deals('?limit=100', 'agent');
  expect(
    before.json.rows.some(
      (r: { conversation_id: string | null }) =>
        r.conversation_id === chatConversation
    )
  ).toBe(true);
  await withdraw('agent', 'conversations.read');
  const after = await deals('?limit=100', 'agent');
  expect(after.status).toBe(200);
  expect(
    after.json.rows.every(
      (r: { conversation_id: string | null }) => r.conversation_id === null
    )
  ).toBe(true);
});

test('el CSV trae una fila por perdido', async () => {
  const { response, status, text } = await exported('', 'owner');
  expect(status).toBe(200);
  expect(response.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
  expect(response.headers.get('Content-Disposition')).toContain('losses-');
  const lines = text.split('\n');
  expect(lines[0]).toBe(
    [
      'closed_at',
      'deal',
      'amount',
      'currency',
      'reason',
      'reason_note',
      'seller',
      'pipeline',
      'stage_when_lost',
      'source',
      'campaign',
      'ad',
      'entry_at',
      'first_response',
      'first_response_minutes',
      'hours_to_loss',
      'contact',
    ]
      .map((h) => `"${h}"`)
      .join(',')
  );
  expect(lines.length - 1).toBe(lostTotal);
  expect(lines[1]).toMatch(/^"\d{4}-\d{2}-\d{2} \d{2}:\d{2}"/);
  expect(text).not.toContain(chatPhone);
});

test('exportar deja rastro', async () => {
  await exported('', 'owner');
  const rows = await must(
    admin
      .from('audit_log')
      .select('action, details')
      .eq('account_id', a.accountId)
      .eq('action', 'losses.exported')
  );
  expect(rows.length).toBeGreaterThan(0);
});

test('el CSV de una vendedora es el suyo', async () => {
  const { status, text } = await exported('', 'agent');
  expect(status).toBe(200);
  expect(text.split('\n').length - 1).toBe(lostByAgent);
});

test('una celda que empieza por = no es una fórmula', async () => {
  const { text } = await exported('', 'owner');
  expect(text).toContain(`"'=1+1"`);
  expect(text).not.toContain(`"=1+1"`);
});
