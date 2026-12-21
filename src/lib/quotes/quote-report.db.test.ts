// Migración 105: informe de cotizaciones por vendedor y moneda.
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
let counter = 0;

interface ReportRow {
  user_id: string | null;
  currency: string;
  sent: number;
  sent_amount: number;
  accepted: number;
  accepted_amount: number;
}

beforeAll(async () => {
  a = await createCompany('qr-a');
  b = await createCompany('qr-b');
  await must(
    admin
      .from('accounts')
      .update({ timezone: 'America/Lima' })
      .eq('id', a.accountId)
      .select()
  );
});

afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});

async function seed(
  company: Company,
  opts: {
    sentBy: string | null;
    sentAt: string | null;
    status?: string;
    acceptedAt?: string | null;
    total?: number;
    currency?: string;
  }
) {
  const chat = await createChat(company);
  const n = ++counter;
  return must(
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
        subtotal: opts.total ?? 100,
        total: opts.total ?? 100,
        sent_at: opts.sentAt,
        sent_by: opts.sentBy,
        accepted_at: opts.acceptedAt ?? null,
        file_path: `account-${company.accountId}/1-quote-1-0000000000000000.png`,
        file_format: 'image',
        valid_until: '2099-12-31T23:59:59Z',
      })
      .select('id')
      .single()
  );
}

async function clean(company: Company) {
  await admin.from('quotes').delete().eq('account_id', company.accountId);
}

async function report(
  company: Company,
  role: 'owner' | 'agent',
  from: string,
  to: string
) {
  const { data, error } = await company.members[role].client.rpc(
    'quote_report',
    {
      p_from: from,
      p_to: to,
    }
  );
  if (error) throw new Error(error.message);
  return data as ReportRow[];
}

describe('quote_report', () => {
  test('cuenta enviadas y aceptadas por vendedor', async () => {
    await clean(a);
    const ana = a.members.owner.userId;
    const beto = a.members.agent.userId;
    await seed(a, { sentBy: ana, sentAt: '2026-12-10T15:00:00Z', total: 100 });
    await seed(a, {
      sentBy: ana,
      sentAt: '2026-12-11T15:00:00Z',
      status: 'accepted',
      acceptedAt: '2026-12-12T15:00:00Z',
      total: 250,
    });
    await seed(a, { sentBy: beto, sentAt: '2026-12-12T15:00:00Z', total: 40 });
    const rows = await report(a, 'owner', '2026-12-01', '2026-12-31');
    expect(rows).toHaveLength(2);
    const rowAna = rows.find((r) => r.user_id === ana)!;
    expect(rowAna).toMatchObject({
      sent: 2,
      sent_amount: 350,
      accepted: 1,
      accepted_amount: 250,
    });
    const rowBeto = rows.find((r) => r.user_id === beto)!;
    expect(rowBeto).toMatchObject({
      sent: 1,
      sent_amount: 40,
      accepted: 0,
      accepted_amount: 0,
    });
  });

  test('no mezcla monedas', async () => {
    await clean(a);
    const ana = a.members.owner.userId;
    await seed(a, {
      sentBy: ana,
      sentAt: '2026-12-10T15:00:00Z',
      currency: 'PEN',
      total: 100,
    });
    await seed(a, {
      sentBy: ana,
      sentAt: '2026-12-10T16:00:00Z',
      currency: 'USD',
      total: 30,
    });
    const rows = await report(a, 'owner', '2026-12-01', '2026-12-31');
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.currency).sort()).toEqual(['PEN', 'USD']);
  });

  test('las anuladas no cuentan', async () => {
    await clean(a);
    const ana = a.members.owner.userId;
    await seed(a, {
      sentBy: ana,
      sentAt: '2026-12-10T15:00:00Z',
      status: 'voided',
    });
    expect(await report(a, 'owner', '2026-12-01', '2026-12-31')).toEqual([]);
  });

  test('el día es el de la empresa', async () => {
    await clean(a);
    const ana = a.members.owner.userId;
    // 03:00 UTC del 11 es el 10 a las 22:00 en Lima.
    await seed(a, { sentBy: ana, sentAt: '2026-12-11T03:00:00Z' });
    const onTenth = await report(a, 'owner', '2026-12-10', '2026-12-10');
    expect(onTenth).toHaveLength(1);
    expect(await report(a, 'owner', '2026-12-11', '2026-12-11')).toEqual([]);
  });

  test('una aceptada fuera del rango no cuenta como aceptada aunque se enviara dentro', async () => {
    await clean(a);
    const ana = a.members.owner.userId;
    await seed(a, {
      sentBy: ana,
      sentAt: '2026-12-10T15:00:00Z',
      status: 'accepted',
      acceptedAt: '2027-01-05T15:00:00Z',
      total: 80,
    });
    const rows = await report(a, 'owner', '2026-12-01', '2026-12-31');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sent: 1, accepted: 0, accepted_amount: 0 });
  });

  test('rango invertido o de más de 366 días → lista vacía', async () => {
    await clean(a);
    await seed(a, {
      sentBy: a.members.owner.userId,
      sentAt: '2026-12-10T15:00:00Z',
    });
    expect(await report(a, 'owner', '2026-12-31', '2026-12-01')).toEqual([]);
    expect(await report(a, 'owner', '2025-01-01', '2026-12-31')).toEqual([]);
  });

  test('otra empresa no aparece', async () => {
    await clean(a);
    await clean(b);
    await seed(b, {
      sentBy: b.members.owner.userId,
      sentAt: '2026-12-10T15:00:00Z',
    });
    expect(await report(a, 'owner', '2026-12-01', '2026-12-31')).toEqual([]);
  });

  test('sin conversations.read no ve nada', async () => {
    await clean(a);
    await seed(a, {
      sentBy: a.members.owner.userId,
      sentAt: '2026-12-10T15:00:00Z',
    });
    await must(
      admin
        .from('workspace_role_permissions')
        .upsert({
          account_id: a.accountId,
          role: 'agent',
          permission: 'conversations.read',
          allowed: false,
        })
        .select()
    );
    try {
      expect(await report(a, 'agent', '2026-12-01', '2026-12-31')).toEqual([]);
    } finally {
      await admin
        .from('workspace_role_permissions')
        .delete()
        .eq('account_id', a.accountId)
        .eq('role', 'agent')
        .eq('permission', 'conversations.read');
    }
  });
});
