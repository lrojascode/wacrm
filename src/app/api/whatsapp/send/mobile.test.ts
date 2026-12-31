import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from './route';

const { cookieClient } = vi.hoisted(() => ({ cookieClient: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: cookieClient }));

const part = (data: object) =>
  Buffer.from(JSON.stringify(data)).toString('base64url');
const token = `${part({ alg: 'HS256' })}.${part({ exp: 4_000_000_000 })}.firma-sintetica`;

const user = { id: 'persona', email_confirmed_at: '2026-01-01' };
const profile = { account_id: 'empresa', account_role: 'agent' };
const account = { id: 'empresa', name: 'Empresa de prueba' };

const TARGETS = [
  ['la conversación', 'conversations', { conversation_id: 'c' }],
  ['el contacto', 'contacts', { contact_id: 'c' }],
] as const;

const send = (target: object, authorization?: string) =>
  POST(
    new Request('http://localhost/api/whatsapp/send', {
      method: 'POST',
      headers: authorization ? { authorization } : {},
      body: JSON.stringify({
        ...target,
        message_type: 'text',
        content_text: 'hola',
      }),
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

describe.each(TARGETS)(
  'envío cuando Supabase no responde al buscar %s',
  (_name, table, target) => {
    it('con token responde 503, no que no existe', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>(async (input) => {
          const { pathname } = new URL(String(input));
          if (pathname === '/auth/v1/user') return Response.json(user);
          if (pathname === '/rest/v1/profiles') return Response.json([profile]);
          if (pathname === '/rest/v1/accounts') return Response.json([account]);
          if (pathname === '/rest/v1/rpc/has_account_permission')
            return Response.json(true);
          if (pathname === `/rest/v1/${table}`)
            return Response.json({}, { status: 500 });
          throw new Error('Petición inesperada a Supabase');
        })
      );

      const response = await send(target, `Bearer ${token}`);
      expect(response.status).toBe(503);
    });

    it('la web sigue recibiendo lo mismo que antes', async () => {
      const failed = { data: null, error: { message: 'x' }, status: 503 };
      const query = (data: object | null) => {
        const builder = {
          select: () => builder,
          eq: () => builder,
          single: async () => (data ? { data, error: null } : failed),
          maybeSingle: async () => (data ? { data, error: null } : failed),
        };
        return builder;
      };
      cookieClient.mockResolvedValue({
        auth: { getUser: async () => ({ data: { user } }) },
        from: (name: string) =>
          query(
            name === 'profiles' ? profile : name === 'accounts' ? account : null
          ),
        rpc: async () => ({ data: true, error: null }),
      });

      expect((await send(target)).status).toBe(404);
    });
  }
);
