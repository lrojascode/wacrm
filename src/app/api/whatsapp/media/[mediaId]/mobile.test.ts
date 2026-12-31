import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { GET, HEAD } from './route';

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));

const part = (data: object) =>
  Buffer.from(JSON.stringify(data)).toString('base64url');
const token = `${part({ alg: 'HS256' })}.${part({ exp: 4_000_000_000 })}.firma-sintetica`;

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://localhost:54321');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'sb_publishable_sintetica');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  ['GET', GET],
  ['HEAD', HEAD],
])(
  '%s con token: si no se puede buscar el adjunto, no dice que falta',
  async (method, handler) => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        const { pathname } = new URL(String(input));
        if (pathname === '/auth/v1/user')
          return Response.json({
            id: 'persona',
            email_confirmed_at: '2026-01-01',
          });
        if (pathname === '/rest/v1/profiles')
          return Response.json([
            { account_id: 'empresa', account_role: 'viewer' },
          ]);
        if (pathname === '/rest/v1/accounts')
          return Response.json([{ id: 'empresa', name: 'Empresa de prueba' }]);
        if (pathname === '/rest/v1/rpc/has_account_permission')
          return Response.json(true);
        return Response.json({}, { status: 500 });
      })
    );

    const response = await handler(
      new Request('http://localhost/api/whatsapp/media/opaco', {
        method,
        headers: { authorization: `Bearer ${token}` },
      }),
      { params: Promise.resolve({ mediaId: 'opaco' }) }
    );

    expect(response.status).toBe(500);
  }
);
