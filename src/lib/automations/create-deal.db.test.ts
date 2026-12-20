import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from 'vitest';

import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  must,
  provider,
  type Company,
} from '@/test/db/harness';

import { runAutomationsForTrigger } from './engine';

let a: Company;
let b: Company;
let stages: Record<'normal' | 'quoting' | 'won' | 'lost' | 'other', string>;
let pipelineId: string;
let otherPipelineId: string;

async function stage(
  company: Company,
  pipeline: string,
  name: string,
  position: number,
  role: string | null
) {
  const row = await must(
    admin
      .from('pipeline_stages')
      .insert({ pipeline_id: pipeline, name, position, role })
      .select('id')
      .single()
  );
  return row.id as string;
}

beforeAll(async () => {
  a = await createCompany('negocio-auto');
  b = await createCompany('negocio-otra');
  const base = (c: Company) => ({
    account_id: c.accountId,
    user_id: c.ownerId,
  });
  pipelineId = (
    await must(
      admin
        .from('pipelines')
        .insert({ ...base(a), name: 'Ventas' })
        .select('id')
        .single()
    )
  ).id;
  otherPipelineId = (
    await must(
      admin
        .from('pipelines')
        .insert({ ...base(b), name: 'Ventas' })
        .select('id')
        .single()
    )
  ).id;
  stages = {
    normal: await stage(a, pipelineId, 'Nuevo', 0, null),
    quoting: await stage(a, pipelineId, 'Cotizando', 1, 'quoting'),
    won: await stage(a, pipelineId, 'Ganados', 2, 'won'),
    lost: await stage(a, pipelineId, 'Perdidos', 3, 'lost'),
    other: await stage(b, otherPipelineId, 'Nuevo', 0, null),
  };
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(() => provider.reset());
afterEach(async () => {
  provider.reset();
  await admin.from('automations').delete().eq('account_id', a.accountId);
  await admin.from('deals').delete().eq('account_id', a.accountId);
});

async function automationCreating(stageId: string) {
  const { id } = await must(
    admin
      .from('automations')
      .insert({
        account_id: a.accountId,
        user_id: a.ownerId,
        name: 'Prueba',
        is_active: true,
        trigger_type: 'new_message_received',
        trigger_config: {},
      })
      .select('id')
      .single()
  );
  await must(
    admin
      .from('automation_steps')
      .insert({
        automation_id: id,
        position: 0,
        step_type: 'create_deal',
        step_config: {
          pipeline_id: pipelineId,
          stage_id: stageId,
          title: 'Pedido',
          value: 10,
        },
      })
      .select('id')
  );
  return id as string;
}

async function run(stageId: string) {
  const id = await automationCreating(stageId);
  const { contactId } = await createChat(a);
  await runAutomationsForTrigger({
    accountId: a.accountId,
    triggerType: 'new_message_received',
    contactId,
    context: { message_text: 'hola' },
  });
  const deals = await must(
    admin
      .from('deals')
      .select('id, status, stage_id')
      .eq('account_id', a.accountId)
  );
  const [log] = await must(
    admin
      .from('automation_logs')
      .select('status, error_message')
      .eq('automation_id', id)
  );
  return { deals, log };
}

describe('create_deal: un negocio no nace en una etapa de cierre', () => {
  test('una automatización crea el negocio abierto en una etapa normal', async () => {
    const { deals, log } = await run(stages.normal);
    expect(deals).toMatchObject([{ status: 'open', stage_id: stages.normal }]);
    expect(log.status).toBe('success');
  });

  test('crear en la etapa de Cotizando queda anotado', async () => {
    const { deals } = await run(stages.quoting);
    expect(deals).toMatchObject([{ status: 'open', stage_id: stages.quoting }]);
    const rows = await must(
      admin
        .from('deal_transitions')
        .select('action, created_deal')
        .eq('deal_id', deals[0].id)
    );
    expect(rows).toMatchObject([{ action: 'quoting', created_deal: true }]);
  });

  test.each(['won', 'lost'] as const)(
    'no crea en la etapa de %s: el paso falla',
    async (role) => {
      const { deals, log } = await run(stages[role]);
      expect(deals).toHaveLength(0);
      expect(log.status).toBe('failed');
      expect(log.error_message).toContain('the stage closes deals');
    }
  );

  test('una etapa de otra empresa no vale', async () => {
    const { deals } = await run(stages.other);
    expect(deals).toHaveLength(0);
  });
});
