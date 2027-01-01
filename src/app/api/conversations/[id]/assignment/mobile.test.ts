import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PATCH } from './route';

const { cookieClient, adminClient } = vi.hoisted(() => ({
  cookieClient: vi.fn(),
  adminClient: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: cookieClient }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: adminClient }));

const part = (data: object) =>
  Buffer.from(JSON.stringify(data)).toString('base64url');
const token = `${part({ alg: 'HS256' })}.${part({ exp: 4_000_000_000 })}.firma-sintetica`;

const id = '11111111-1111-4111-8111-111111111111';
const profile = { account_id: 'empresa', account_role: 'agent' };
const account = { id: 'empresa', name: 'Empresa de prueba' };
const user = { id: 'persona', email_confirmed_at: '2026-01-01' };

/** La sesión se resuelve; leer a la persona elegida o el chat no responde. */
function cookieSession() {
  let profiles = 0;
  return {
    auth: { getUser: async () => ({ data: { user } }) },
    rpc: async () => ({ data: true, error: null }),
    from(table: string) {
      const down = { data: null, error: { message: 'x' }, status: 503 };
      const answer = async () => {
        if (table === 'accounts') return { data: account, error: null };
        if (table === 'profiles' && profiles++ === 0)
          return { data: profile, error: null };
        return down;
      };
      // El cambio no toca ninguna fila; las lecturas fallan.
      let writing = false;
      const builder = {
        select: () => builder,
        update: () => {
          writing = true;
          return builder;
        },
        eq: () => builder,
        or: () => builder,
        not: () => builder,
        single: answer,
        maybeSingle: async () =>
          writing ? { data: null, error: null } : answer(),
      };
      return builder;
    },
  };
}

function bearerSupabase() {
  let profiles = 0;
  return vi.fn<typeof fetch>(async (input, init) => {
    const { pathname } = new URL(String(input));
    if (pathname === '/auth/v1/user') return Response.json(user);
    if (pathname === '/rest/v1/rpc/has_account_permission')
      return Response.json(true);
    if (pathname === '/rest/v1/accounts') return Response.json([account]);
    if (pathname === '/rest/v1/profiles' && profiles++ === 0)
      return Response.json([profile]);
    // El cambio no toca ninguna fila; las lecturas fallan.
    if (init?.method === 'PATCH') return Response.json([]);
    return Response.json({}, { status: 500 });
  });
}

const assign = (assignedAgentId: string | null, authorization?: string) =>
  PATCH(
    new Request(`http://localhost/api/conversations/${id}/assignment`, {
      method: 'PATCH',
      headers: authorization ? { authorization } : {},
      body: JSON.stringify({ assignedAgentId }),
    }),
    { params: Promise.resolve({ id }) }
  );

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://localhost:54321');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'sb_publishable_sintetica');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.each([
  ['la persona elegida', id],
  ['el chat', null],
])('asignación cuando Supabase no responde al leer %s', (_name, assignee) => {
  it('con token responde 503', async () => {
    vi.stubGlobal('fetch', bearerSupabase());
    expect((await assign(assignee, `Bearer ${token}`)).status).toBe(503);
  });

  it('la web sigue recibiendo lo mismo que antes', async () => {
    cookieClient.mockResolvedValue(cookieSession());
    expect((await assign(assignee)).status).toBe(404);
  });
});
