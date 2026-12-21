import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';

import {
  admin,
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

import { GET } from './route';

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
afterEach(async () => {
  await admin
    .from('workspace_role_permissions')
    .delete()
    .eq('account_id', a.accountId);
});

async function list(role: Role) {
  session.client = a.members[role].client;
  const response = await GET(
    new Request('http://localhost/api/mentions/members')
  );
  return { status: response.status, text: await response.text() };
}
const withdraw = async (role: Role, permission: string) =>
  must(
    admin
      .from('workspace_role_permissions')
      .insert({ account_id: a.accountId, role, permission, allowed: false })
      .select()
  );

test('lista al equipo sin quien pregunta', async () => {
  const { status, text } = await list('agent');
  expect(status).toBe(200);
  const members = JSON.parse(text).members as Array<{
    user_id: string;
    mentionable: boolean;
  }>;
  const others = (Object.keys(a.members) as Role[]).filter(
    (role) => role !== 'agent'
  );
  expect(members.map((member) => member.user_id).sort()).toEqual(
    others.map((role) => a.members[role].userId).sort()
  );
  expect(members.some((member) => member.user_id === b.ownerId)).toBe(false);
  expect(members.every((member) => member.mentionable)).toBe(true);
});

test('quien no puede ver el chat sale marcado', async () => {
  await withdraw('viewer', 'conversations.read');
  const { text } = await list('agent');
  const viewer = (
    JSON.parse(text).members as Array<{ user_id: string; mentionable: boolean }>
  ).find((member) => member.user_id === a.members.viewer.userId);
  expect(viewer?.mentionable).toBe(false);
});

test('sin permiso para ver al equipo, la lista queda vacía', async () => {
  await withdraw('agent', 'members.read');
  const { status, text } = await list('agent');
  expect(status).toBe(200);
  expect(JSON.parse(text).members).toEqual([]);
});

test('no devuelve correos', async () => {
  const { text } = await list('agent');
  expect(text).not.toContain('@');
});

test('quien no puede escribir notas no entra', async () => {
  expect((await list('viewer')).status).toBe(403);
});
