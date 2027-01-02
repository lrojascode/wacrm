import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from './route';

const { cookieClient, adminClient } = vi.hoisted(() => ({
  cookieClient: vi.fn(),
  adminClient: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: cookieClient }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: adminClient }));

const part = (data: object) =>
  Buffer.from(JSON.stringify(data)).toString('base64url');
const token = `${part({ alg: 'HS256' })}.${part({ exp: 4_000_000_000 })}.firma-sintetica`;

const rows: Record<string, object> = {
  profiles: { account_id: 'empresa', account_role: 'agent' },
  accounts: { id: 'empresa', name: 'Empresa de prueba' },
  messages: { id: 'm', message_id: 'wamid.m', conversation_id: 'c' },
  conversations: {
    id: 'c',
    account_id: 'empresa',
    contact: { phone: '51900000000', wa_user_id: null, wa_phone: null },
  },
};
const user = { id: 'persona', email_confirmed_at: '2026-01-01' };

/** Un cliente cuya tabla `down` no responde. */
const client = (down: string) => ({
  auth: { getUser: async () => ({ data: { user } }) },
  rpc: async () => ({ data: true, error: null }),
  from(table: string) {
    const answer = async () =>
      table === down
        ? { data: null, error: { message: 'x' }, status: 503 }
        : { data: rows[table] ?? null, error: null, status: 200 };
    const builder = {
      select: () => builder,
      eq: () => builder,
      single: answer,
      maybeSingle: answer,
    };
    return builder;
  },
});

const react = (authorization?: string) =>
  POST(
    new Request('http://localhost/api/whatsapp/react', {
      method: 'POST',
      headers: authorization ? { authorization } : {},
      body: JSON.stringify({ message_id: 'm', emoji: '👍' }),
    })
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
  ['messages', 404],
  ['conversations', 404],
  ['whatsapp_config', 400],
])('reacción cuando Supabase no responde al leer %s', (table, web) => {
  beforeEach(() => {
    adminClient.mockReturnValue(client(table));
  });

  it('con token responde 503', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        const { pathname } = new URL(String(input));
        if (pathname === '/auth/v1/user') return Response.json(user);
        if (pathname === '/rest/v1/rpc/has_account_permission')
          return Response.json(true);
        const name = pathname.replace('/rest/v1/', '');
        if (name === table) return Response.json({}, { status: 500 });
        if (!rows[name]) throw new Error('Petición inesperada a Supabase');
        return Response.json([rows[name]]);
      })
    );
    expect((await react(`Bearer ${token}`)).status).toBe(503);
  });

  it('la web sigue recibiendo lo mismo que antes', async () => {
    cookieClient.mockResolvedValue(client(table));
    expect((await react()).status).toBe(web);
  });
});
