import { inspect } from 'node:util';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { GET as permissions } from '@/app/api/account/permissions/route';
import { withRoute } from '@/lib/auth/guard';
import { log } from '@/lib/observability/log';
import { AUTH_LIMIT_MS } from '@/lib/supabase/time-limit';

const { cookieClient } = vi.hoisted(() => ({ cookieClient: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: cookieClient }));

const user = { id: 'persona-movil', email_confirmed_at: '2026-01-01' };
const account = { id: 'empresa-movil', name: 'Empresa de prueba' };

const part = (data: object) =>
  Buffer.from(JSON.stringify(data)).toString('base64url');
const jwt = (aal = 'aal1') =>
  `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ aal, exp: 4_000_000_000 })}.firma-sintetica`;

function request(authorization?: string, cookie?: string) {
  const headers = new Headers();
  if (authorization) headers.set('authorization', authorization);
  if (cookie) headers.set('cookie', cookie);
  return new Request('http://localhost/api/account/permissions', { headers });
}

function cookieSession() {
  cookieClient.mockResolvedValue({
    auth: {
      getUser: async () => ({ data: { user: { ...user, id: 'persona-web' } } }),
    },
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data:
              table === 'profiles'
                ? { account_id: 'empresa-web', account_role: 'owner' }
                : { id: 'empresa-web', name: 'Empresa de prueba web' },
          }),
        }),
      }),
    }),
    rpc: async () => ({ data: ['reports.read'] }),
  });
}

function authAndData(
  token: string,
  factors: { status: string }[] = [],
  role = 'viewer'
) {
  return fetchMock.mockImplementation(async (input, init) => {
    expect(new Headers(init?.headers).get('authorization')).toBe(
      `Bearer ${token}`
    );
    expect(new Headers(init?.headers).get('cookie')).toBeNull();
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    switch (new URL(String(input)).pathname) {
      case '/auth/v1/user':
        return Response.json({ ...user, factors });
      case '/rest/v1/profiles':
        return Response.json([{ account_id: account.id, account_role: role }]);
      case '/rest/v1/accounts':
        return Response.json([account]);
      case '/rest/v1/rpc/get_workspace_permissions':
        return Response.json(['reports.read']);
      case '/rest/v1/rpc/has_account_permission':
        return Response.json(false);
      default:
        throw new Error('Petición inesperada a Supabase');
    }
  });
}

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  cookieClient.mockReset();
  cookieClient.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: null } }) },
  });
  fetchMock.mockReset();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://localhost:54321');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'sb_publishable_sintetica');
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('usa la persona del token también en la base cuando llega otra sesión por cookie', async () => {
  const token = jwt();
  authAndData(token);
  cookieSession();

  const response = await permissions(
    request(`Bearer ${token}`, 'sb-localhost-auth-token=sesion-web')
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    accountId: account.id,
    permissions: ['reports.read'],
  });
  expect(fetchMock).toHaveBeenCalledTimes(4);
  expect(cookieClient).not.toHaveBeenCalled();
});

it.each([
  ['falso', 'bad_jwt', 403, false],
  ['vencido', 'bad_jwt', 403, false],
  ['de sesión cerrada', 'session_not_found', 403, false],
  ['rechazado con una cookie válida', 'bad_jwt', 403, true],
] as const)(
  'rechaza con 401 un token %s',
  async (name, code, status, withCookie) => {
    const token =
      name === 'vencido'
        ? `${part({ alg: 'HS256' })}.${part({ exp: 1 })}.firma-sintetica`
        : jwt();
    fetchMock.mockResolvedValue(
      Response.json({ error_code: code }, { status })
    );
    if (withCookie) cookieSession();

    const response = await permissions(
      request(
        `Bearer ${token}`,
        withCookie ? 'sb-localhost-auth-token=sesion-web' : undefined
      )
    );
    expect(response.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new URL(String(fetchMock.mock.calls[0][0])).pathname).toBe(
      '/auth/v1/user'
    );
    expect(cookieClient).not.toHaveBeenCalled();
  }
);

it.each([
  ['clave de la API pública', 'Bearer wacrm_live_sintetica'],
  ['clave pública de Supabase', 'Bearer sb_publishable_sintetica'],
  ['Basic', 'Basic aaa.bbb.ccc'],
])(
  'sigue usando la sesión web ante una credencial de tipo %s',
  async (_name, authorization) => {
    expect((await permissions(request(authorization))).status).toBe(401);
    cookieSession();
    expect(
      (
        await permissions(
          request(authorization, 'sb-localhost-auth-token=sesion-web')
        )
      ).status
    ).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  }
);

it('una ruta solo web sigue exigiendo cookies si recibe un token válido', async () => {
  const token = jwt();
  authAndData(token);
  const handler = vi.fn(() => new Response());
  const route = withRoute({ minRole: 'viewer' }, handler);

  expect((await route(request(`Bearer ${token}`))).status).toBe(401);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(handler).not.toHaveBeenCalled();
});

it('mantiene la exigencia de rol y de permiso para el token móvil', async () => {
  const token = jwt();
  authAndData(token);
  const handler = vi.fn(() => new Response());

  const admin = withRoute({ minRole: 'admin', mobile: true }, handler);
  expect((await admin(request(`Bearer ${token}`))).status).toBe(403);

  const reports = withRoute(
    { minRole: 'viewer', permissions: ['reports.read'], mobile: true },
    handler
  );
  expect((await reports(request(`Bearer ${token}`))).status).toBe(403);
  expect(handler).not.toHaveBeenCalled();
});

it.each([
  ['aal1', 403],
  ['aal2', 200],
] as const)(
  'aplica el segundo factor usando las claims del token (%s)',
  async (aal, status) => {
    const token = jwt(aal);
    authAndData(token, [{ status: 'verified' }]);

    const response = await permissions(request(`Bearer ${token}`));
    expect(response.status).toBe(status);
    if (status === 403)
      expect(await response.json()).toMatchObject({
        code: 'mfa_challenge_required',
      });
  }
);

it('devuelve 503 cuando Auth no responde dentro del plazo', async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchMock.mockImplementation(
    (_input, init) =>
      new Promise((_resolve, reject) => {
        const signal = init!.signal!;
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        });
      })
  );

  const response = permissions(request(`Bearer ${jwt()}`));
  await vi.advanceTimersByTimeAsync(AUTH_LIMIT_MS);
  expect((await response).status).toBe(503);
});

it('devuelve 503 si Auth deja de responder al verificar el segundo factor', async () => {
  const token = jwt();
  const fetch = authAndData(token, [
    { status: 'verified' },
  ]).getMockImplementation()!;
  let authCalls = 0;
  fetchMock.mockImplementation(async (input, init) => {
    if (
      new URL(String(input)).pathname === '/auth/v1/user' &&
      ++authCalls === 2
    ) {
      return Response.json({}, { status: 503 });
    }
    return fetch(input, init);
  });

  expect((await permissions(request(`Bearer ${token}`))).status).toBe(503);
});

it('devuelve 503 si la guardia no puede comprobar un permiso', async () => {
  const token = jwt();
  const fetch = authAndData(token).getMockImplementation()!;
  fetchMock.mockImplementation(async (input, init) =>
    String(input).includes('has_account_permission')
      ? Response.json({}, { status: 503 })
      : fetch(input, init)
  );
  const route = withRoute(
    { minRole: 'viewer', permissions: ['reports.read'], mobile: true },
    () => new Response()
  );

  expect((await route(request(`Bearer ${token}`))).status).toBe(503);
});

it('devuelve 503 si la consulta de permisos no recibe respuesta', async () => {
  const token = jwt();
  const fetch = authAndData(token).getMockImplementation()!;
  fetchMock.mockImplementation(async (input, init) => {
    if (
      new URL(String(input)).pathname ===
      '/rest/v1/rpc/get_workspace_permissions'
    ) {
      throw new DOMException('Sin respuesta', 'AbortError');
    }
    return fetch(input, init);
  });

  expect((await permissions(request(`Bearer ${token}`))).status).toBe(503);
});

it('el contexto que pasa por la redacción de logs no contiene la cabecera ni el token', async () => {
  const token = jwt('aal2');
  authAndData(token, [{ status: 'verified' }]);
  const output = vi.spyOn(console, 'error').mockImplementation(() => {});
  const route = withRoute({ minRole: 'viewer', mobile: true }, (ctx, req) => {
    expect(inspect(ctx, { depth: null, showHidden: true })).not.toContain(
      token
    );
    log.error('prueba.contexto', {
      error: { message: 'Petición de prueba', headers: req.headers, ctx },
    });
    return new Response();
  });

  expect((await route(request(`Bearer ${token}`))).status).toBe(200);
  expect(output).toHaveBeenCalledOnce();
  const entry = JSON.parse(output.mock.calls[0][0]);
  expect(entry).toMatchObject({
    event: 'prueba.contexto',
    account_id: account.id,
    user_id: user.id,
  });
  expect(JSON.stringify(entry)).not.toContain(token);
  expect(JSON.stringify(entry)).not.toMatch(/authorization/i);
});
