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
import { mentionToken } from '@/lib/notes/mentions';

const session = vi.hoisted(() => ({ client: null as unknown }));
const push = vi.hoisted(() => ({ after: vi.fn(), send: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => session.client,
}));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: push.after,
}));
vi.mock('@/lib/push/deliver', () => ({ sendAccountPush: push.send }));

import { POST } from './route';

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
beforeEach(() => {
  push.after.mockReset();
  push.send.mockReset();
});
afterEach(async () => {
  await admin
    .from('workspace_role_permissions')
    .delete()
    .eq('account_id', a.accountId);
});

async function save(
  contactId: string,
  text: unknown,
  role: Role = 'agent',
  raw?: string
) {
  session.client = a.members[role].client;
  const response = await POST(
    new Request('http://localhost/api', {
      method: 'POST',
      body: raw ?? JSON.stringify({ text }),
    }),
    { params: Promise.resolve({ id: contactId }) }
  );
  return {
    status: response.status,
    body: await response.json().catch(() => null),
  };
}
const noteCount = async (accountId: string) =>
  (
    await must(
      admin.from('contact_notes').select('id').eq('account_id', accountId)
    )
  ).length;
const alerts = async (userId: string) =>
  must(
    admin
      .from('notifications')
      .select('id')
      .eq('account_id', a.accountId)
      .eq('user_id', userId)
      .eq('type', 'note_mention')
  );

test('una nota sin menciones se guarda como antes', async () => {
  const { contactId } = await createChat(a);
  const { status, body } = await save(contactId, '  Llamar mañana  ');
  expect(status).toBe(201);
  expect(body.note).toMatchObject({
    user_id: a.members.agent.userId,
    note_text: 'Llamar mañana',
  });
  expect(body.mentions).toEqual({ notified: [], skipped: [], failed: false });
  expect(push.after).not.toHaveBeenCalled();
});

test('con una mención válida avisa y envía push', async () => {
  const { contactId, conversationId } = await createChat(a);
  const target = a.members.admin.userId;
  const { status, body } = await save(
    contactId,
    `Mira esto ${mentionToken('Ada', target)}`
  );
  expect(status).toBe(201);
  expect(body.mentions.notified).toEqual([target]);
  expect(await alerts(target)).toHaveLength(1);
  expect(push.after).toHaveBeenCalledTimes(1);
  await push.after.mock.calls[0][0]();
  expect(push.send).toHaveBeenCalledWith({
    accountId: a.accountId,
    userIds: [target],
    kind: 'mention',
    conversationId,
    noteId: body.note.id,
  });
});

test('mencionarse a uno mismo no avisa', async () => {
  const { contactId } = await createChat(a);
  const me = a.members.agent.userId;
  const { status, body } = await save(
    contactId,
    `Nota ${mentionToken('Yo', me)}`
  );
  expect(status).toBe(201);
  expect(body.mentions).toEqual({ notified: [], skipped: [], failed: false });
  expect(await alerts(me)).toHaveLength(0);
  expect(push.after).not.toHaveBeenCalled();
});

test('alguien de otra empresa queda fuera', async () => {
  const { contactId } = await createChat(a);
  const { status, body } = await save(
    contactId,
    `Nota ${mentionToken('Otro', b.ownerId)}`
  );
  expect(status).toBe(201);
  expect(body.mentions.skipped).toEqual([b.ownerId]);
  expect(body.mentions.notified).toEqual([]);
  expect(push.after).not.toHaveBeenCalled();
});

test('once menciones no se guardan', async () => {
  const { contactId } = await createChat(a);
  const before = await noteCount(a.accountId);
  const text = Array.from({ length: 11 }, (_, i) =>
    mentionToken(
      `P${i}`,
      `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
    )
  ).join(' ');
  const { status, body } = await save(contactId, text);
  expect(status).toBe(422);
  expect(body).toEqual({ error: 'too_many_mentions', limit: 10 });
  expect(await noteCount(a.accountId)).toBe(before);
});

test('texto vacío, demasiado largo o cuerpo que no es JSON', async () => {
  const { contactId } = await createChat(a);
  expect((await save(contactId, '   ')).status).toBe(400);
  expect((await save(contactId, 'x'.repeat(10_001))).status).toBe(400);
  expect((await save(contactId, null, 'agent', 'no es json')).status).toBe(400);
});

test('un contacto ajeno o inexistente da la misma respuesta', async () => {
  const foreign = await createChat(b);
  const before = await noteCount(b.accountId);
  expect((await save(foreign.contactId, 'Hola')).status).toBe(404);
  expect(
    (await save('7f0e6c1a-2b3d-4e5f-8a9b-0c1d2e3f4a5b', 'Hola')).status
  ).toBe(404);
  expect((await save('abc', 'Hola')).status).toBe(404);
  expect(await noteCount(b.accountId)).toBe(before);
});

test('quien no puede escribir notas no entra', async () => {
  const { contactId } = await createChat(a);
  expect((await save(contactId, 'Hola', 'viewer')).status).toBe(403);
  await must(
    admin
      .from('workspace_role_permissions')
      .insert({
        account_id: a.accountId,
        role: 'agent',
        permission: 'contacts.write',
        allowed: false,
      })
      .select()
  );
  expect((await save(contactId, 'Hola')).status).toBe(403);
});

test('un contacto sin conversación avisa sin push', async () => {
  const contact = await must(
    admin
      .from('contacts')
      .insert({
        account_id: a.accountId,
        user_id: a.ownerId,
        phone: `519${Date.now().toString().slice(-8)}`,
        name: 'Sin chat',
      })
      .select('id')
      .single()
  );
  const target = a.members.admin.userId;
  const { status, body } = await save(
    contact.id as string,
    `Nota ${mentionToken('Ada', target)}`
  );
  expect(status).toBe(201);
  expect(body.mentions.notified).toEqual([target]);
  const rows = await must(
    admin
      .from('notifications')
      .select('conversation_id')
      .eq('account_id', a.accountId)
      .eq('user_id', target)
      .eq('type', 'note_mention')
      .eq('contact_id', contact.id)
  );
  expect(rows).toHaveLength(1);
  expect(rows[0].conversation_id).toBeNull();
  expect(push.after).not.toHaveBeenCalled();
});
