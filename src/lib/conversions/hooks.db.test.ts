// Los enganches del cierre de negocios anotan y cancelan los avisos a anuncios.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from 'vitest';

import {
  closeDealAsWon,
  setQuoting,
  undoDealClose,
} from '@/lib/deals/transitions';
import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  must,
  provider,
  type Company,
} from '@/test/db/harness';
import { dispatchDueConversions } from './dispatch';
import {
  ago,
  cleanCompany,
  enable,
  MINUTE,
  rowsOf,
  withPipeline,
} from './db-fixtures';

let a: Company;

const actor = () => ({ accountId: a.accountId, userId: a.ownerId });
const close = (contactId: string) =>
  closeDealAsWon(actor(), {
    contactId,
    expectedDealId: null,
    requestId: crypto.randomUUID(),
    source: 'chat',
    value: '150.50',
  });

beforeAll(async () => {
  a = await createCompany('hook-a');
  await withPipeline(a);
});
afterAll(() => dropCompany(a));
beforeEach(async () => {
  provider.reset();
  await cleanCompany(a);
});

describe('enganches de conversiones', () => {
  test('al ganar, la fila aparece sin esperar a la tarea', async () => {
    await enable(a);
    const chat = await createChat(a);
    const result = await close(chat.contactId);
    expect(result.ok).toBe(true);
    const rows = await rowsOf(a.accountId);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('pending');
  });

  test('con el envío apagado, ganar no deja nada', async () => {
    const chat = await createChat(a);
    await close(chat.contactId);
    expect(await rowsOf(a.accountId)).toHaveLength(0);
  });

  test('deshacer cancela al momento', async () => {
    await enable(a);
    const chat = await createChat(a);
    const result = await close(chat.contactId);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    await undoDealClose(actor(), result.transition_id);
    const [row] = await rowsOf(a.accountId);
    expect([row.status, row.reason]).toEqual(['cancelled', 'undone']);
  });

  test('el botón Cotizando anota el cliente potencial si está pedido', async () => {
    await enable(a, {
      qualified_lead_enabled: true,
      qualified_lead_enabled_at: ago(MINUTE),
    });
    const chat = await createChat(a);
    await setQuoting(actor(), {
      contactId: chat.contactId,
      expectedDealId: null,
    });
    const rows = await rowsOf(a.accountId);
    expect(rows.map((r) => r.event_name)).toEqual(['QualifiedLead']);
  });

  test('si el enganche falla, la venta queda y la tarea la recoge', async () => {
    await enable(a);
    const chat = await createChat(a);
    provider.dbFail = (url) => url.includes('/rpc/meta_conversion_enqueue');
    const result = await close(chat.contactId);
    expect(result.ok).toBe(true);
    const deal = await must(
      admin
        .from('deals')
        .select('status')
        .eq('account_id', a.accountId)
        .single()
    );
    expect(deal.status).toBe('won');
    expect(await rowsOf(a.accountId)).toHaveLength(0);

    provider.dbFail = undefined;
    await dispatchDueConversions();
    expect(await rowsOf(a.accountId)).toHaveLength(1);
  });
});
