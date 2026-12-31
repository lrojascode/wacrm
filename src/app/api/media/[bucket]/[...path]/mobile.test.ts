import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { GET, HEAD } from './route';

const cookieClient = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/server', () => ({ createClient: cookieClient }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    storage: {
      from: () => ({
        createSignedUrl: async () => ({
          data: { signedUrl: 'https://store.test/archivo?token=firmado' },
          error: null,
        }),
        info: async () => ({ data: { size: 12 }, error: null }),
      }),
    },
  }),
}));

const part = (data: object) =>
  Buffer.from(JSON.stringify(data)).toString('base64url');
const token = `${part({ alg: 'HS256' })}.${part({ exp: 4_000_000_000 })}.firma-sintetica`;
const URL_FILE = 'http://localhost/api/media/chat-media/account-empresa/a.pdf';

const ask = (handler: typeof GET, method = 'GET') =>
  handler(
    new Request(URL_FILE, {
      method,
      headers: { authorization: `Bearer ${token}` },
    })
  );

const fetchMock = vi.fn<typeof fetch>(async (input) => {
  const { pathname } = new URL(String(input));
  if (pathname === '/auth/v1/user')
    return Response.json({
      id: 'persona',
      email_confirmed_at: '2026-01-01',
    });
  if (pathname === '/rest/v1/profiles')
    return Response.json([{ account_id: 'empresa', account_role: 'viewer' }]);
  return Response.json([{ id: 'empresa', name: 'Empresa de prueba' }]);
});

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://localhost:54321');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'sb_publishable_sintetica');
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('redirige a Storage sin reenviar la cabecera ni llevar el token en la dirección', async () => {
  const response = await ask(GET);

  expect(response.status).toBe(302);
  expect(response.headers.get('authorization')).toBeNull();
  expect(response.headers.get('location')).not.toContain(token);
  expect(JSON.stringify([...response.headers])).not.toContain(token);
  expect(cookieClient).not.toHaveBeenCalled();
});

it('describe el archivo con la misma sesión', async () => {
  expect((await ask(HEAD, 'HEAD')).status).toBe(200);
});

it('una caída de Supabase responde 503, no que falta la sesión o el archivo', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 503 }));

  expect((await ask(GET)).status).toBe(503);
});
