import { afterAll, beforeAll, expect, test } from 'vitest';

import { processWebhook } from '@/lib/whatsapp/webhook-processing';

import {
  admin,
  createChat,
  createCompany,
  createContacts,
  dropCompany,
  inboundPayload,
  inRollback,
  must,
  provider,
  ROLES,
  textMessage,
  type Company,
} from './harness';

let a: Company;
let b: Company;
beforeAll(async () => {
  a = await createCompany('a');
  b = await createCompany('b');
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});

test('cada sesión solo ve los contactos de su empresa', async () => {
  await createChat(a);
  const seen = await must(
    a.members.agent.client.from('contacts').select('account_id')
  );
  expect(seen.map((row) => row.account_id)).toEqual([a.accountId]);
  expect(
    await must(b.members.owner.client.from('contacts').select('id'))
  ).toEqual([]);
});

test('inRollback aplica RLS y no deja rastro', async () => {
  const visible = await inRollback(async (db, as) => {
    await db.query(
      "insert into tags (account_id, user_id, name) values ($1, $2, 'temporal')",
      [a.accountId, a.ownerId]
    );
    await as(b.ownerId);
    return (await db.query("select 1 from tags where name = 'temporal'"))
      .rowCount;
  });
  expect(visible).toBe(0);
  expect(
    await must(admin.from('tags').select('id').eq('account_id', a.accountId))
  ).toEqual([]);
});

test('un entrante llega a la base real con Meta simulada', async () => {
  await processWebhook(
    inboundPayload(
      a,
      textMessage('51999000111', 'hola', 'wamid.HARNESS')
    ) as never
  );
  const rows = await must(
    admin
      .from('messages')
      .select('content_text')
      .eq('message_id', 'wamid.HARNESS')
  );
  expect(rows).toEqual([{ content_text: 'hola' }]);
  expect(
    provider.calls.every(
      (call) => new URL(call.url).hostname === 'graph.facebook.com'
    )
  ).toBe(true);
});

test('PostgREST recorta a 1000 filas: una lectura sin paginar lo nota', async () => {
  const c = await createCompany('c');
  try {
    await readInChunks(c);
  } finally {
    await dropCompany(c);
  }
});

async function readInChunks(c: Company) {
  const rows = await createContacts(c, 1001);
  const first = await must(
    admin.from('contacts').select('id').eq('account_id', c.accountId)
  );
  expect(first.length).toBe(1000);
  const rest = await must(
    admin
      .from('contacts')
      .select('id')
      .eq('account_id', c.accountId)
      .range(1000, 1999)
  );
  expect(first.length + rest.length).toBe(rows.length);
}

test('los filtros por empresa se aplican de verdad con la clave de servicio', async () => {
  await createChat(b);
  const seenByB = await must(
    admin.from('contacts').select('account_id').eq('account_id', b.accountId)
  );
  expect(seenByB.every((row) => row.account_id === b.accountId)).toBe(true);
  expect(seenByB.length).toBe(1);
});

test('los cuatro miembros se crean a la vez, cada uno con su rol y su sesión', async () => {
  const steps: string[] = [];
  provider.dbFail = (url, init) => {
    if (init?.method === 'POST' && url.endsWith('/auth/v1/admin/users'))
      steps.push('alta');
    if (url.includes('/auth/v1/token')) steps.push('entrada');
    return false;
  };
  const c = await createCompany('d').finally(() => provider.reset());
  try {
    // Primero la persona propietaria; después, las cuatro altas sin esperar a ninguna entrada.
    expect(steps.slice(0, 6)).toEqual([
      'alta',
      'entrada',
      'alta',
      'alta',
      'alta',
      'alta',
    ]);
    expect(Object.keys(c.members)).toEqual(ROLES);
    for (const role of ROLES) {
      const { client, userId } = c.members[role];
      const own = await must(
        client
          .from('profiles')
          .select('account_id, account_role')
          .eq('user_id', userId)
          .single()
      );
      expect(own).toEqual({ account_id: c.accountId, account_role: role });
    }
  } finally {
    await dropCompany(c);
  }
});

test('una caída simulada de la base agota los reintentos sin esperas', async () => {
  let attempts = 0;
  provider.dbFail = () => {
    attempts += 1;
    return true;
  };
  const start = performance.now();
  const { error } = await admin
    .from('tags')
    .select('id')
    .limit(1)
    .then((result) => result);
  const elapsed = performance.now() - start;
  provider.reset();
  expect(error?.message).toBe('simulated outage');
  expect(attempts).toBe(4);
  expect(elapsed).toBeLessThan(900);
});
