// Las rutas de la descarga por partes: quién entra, qué se audita y cuándo
// consta como entregada. La base se prueba en media-export.db.test.ts.
import { beforeEach, expect, it, vi } from 'vitest';

import { ForbiddenError, ReauthRequiredError } from '@/lib/auth/account';

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  requireFreshAuth: vi.fn(),
  recordAudit: vi.fn(),
  find: vi.fn(),
  stats: vi.fn(),
  open: vi.fn(),
  zone: vi.fn(),
  rpc: vi.fn(),
  update: vi.fn(),
  parts: vi.fn(),
  store: { current: {} as object | null },
  order: [] as string[],
}));
vi.mock('@/lib/auth/account', async (original) => ({
  ...(await original<typeof import('@/lib/auth/account')>()),
  requireRole: mocks.requireRole,
  requireFreshAuth: mocks.requireFreshAuth,
}));
vi.mock('@/lib/audit/record', () => ({ recordAudit: mocks.recordAudit }));
vi.mock('@/lib/storage/media-store', () => ({
  mediaStore: () => mocks.store.current,
}));
vi.mock('@/lib/storage/inbound-media-state', () => ({
  findMediaExport: mocks.find,
  mediaExportStats: mocks.stats,
  openMediaExport: mocks.open,
  accountTimeZone: mocks.zone,
}));
vi.mock('@/lib/export/media-zip', () => ({ mediaParts: mocks.parts }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc: mocks.rpc,
    from: () => ({
      update: (values: object) => ({
        eq: () => ({ eq: () => mocks.update(values) }),
      }),
    }),
  }),
}));
vi.mock('@/lib/observability/log', () => ({
  log: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const { POST } = await import('./route');
const { GET, HEAD } = await import('./[id]/route');
const { POST: CONFIRM } = await import('./[id]/confirm/route');

const ID = '00000000-0000-4000-8000-000000000001';
const ctx = { accountId: 'account-1', userId: 'user-1' };
const request = (init?: RequestInit) =>
  new Request(`http://localhost/api/export/media/${ID}`, init);
const params = (id = ID) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.order.length = 0;
  mocks.store.current = {};
  mocks.requireRole.mockResolvedValue(ctx);
  mocks.find.mockResolvedValue({ createdAt: '2026-12-20T00:00:00Z' });
  mocks.stats.mockResolvedValue({
    files: 2,
    bytes: 6,
    from: '2026-11-01T03:00:00+00:00',
    to: '2026-12-02T12:00:00+00:00',
  });
  mocks.zone.mockResolvedValue('America/Lima');
  mocks.recordAudit.mockImplementation(async () => {
    mocks.order.push('audit');
  });
  mocks.update.mockImplementation(async () => {
    mocks.order.push('delivered');
    return { error: null };
  });
  mocks.parts.mockImplementation(async function* () {
    mocks.order.push('byte');
    yield { name: 'a.txt', input: 'hola' };
  });
});

it.each([
  ['POST', () => POST()],
  ['HEAD', () => HEAD(request(), params())],
  ['GET', () => GET(request(), params())],
  ['confirm', () => CONFIRM(request({ method: 'POST' }), params())],
])('%s: solo el propietario', async (_name, call) => {
  mocks.requireRole.mockRejectedValue(new ForbiddenError('Insufficient role'));
  expect((await call()).status).toBe(403);
  expect(mocks.requireRole).toHaveBeenCalledWith('owner');
  expect(mocks.order).toEqual([]);
});

it.each([
  ['POST', () => POST()],
  ['HEAD', () => HEAD(request(), params())],
  ['GET', () => GET(request(), params())],
])('%s: pide una autenticación reciente', async (_name, call) => {
  mocks.requireFreshAuth.mockRejectedValue(new ReauthRequiredError());
  const response = await call();
  expect(response.status).toBe(403);
  expect(response.headers.get('x-error-code')).toBe(
    _name === 'HEAD' ? 'reauth_required' : null
  );
  expect(mocks.recordAudit).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it('GET audita antes del primer byte y marca la entrega al final', async () => {
  const response = await GET(request(), params());
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('application/zip');
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('content-disposition')).toBe(
    'attachment; filename="archivos-2026-10-31-a-2026-12-02.zip"'
  );
  expect(mocks.recordAudit).toHaveBeenCalledWith(ctx, 'media.exported', {
    export_id: ID,
    files: 2,
    bytes: 6,
  });
  await response.arrayBuffer();
  expect(mocks.order).toEqual(['audit', 'byte', 'delivered']);
  expect(mocks.update).toHaveBeenCalledWith({
    delivered_at: expect.any(String),
  });
});

it('si la auditoría falla no sale nada', async () => {
  mocks.recordAudit.mockRejectedValue(new Error('sin registro'));
  const response = await GET(request(), params());
  expect(response.status).toBe(500);
  expect(mocks.parts).not.toHaveBeenCalled();
});

it('un fallo al leer no marca la entrega', async () => {
  mocks.parts.mockImplementation(async function* () {
    yield { name: 'a.txt', input: 'hola' };
    throw new Error('almacén caído');
  });
  const response = await GET(request(), params());
  await expect(response.arrayBuffer()).rejects.toThrow();
  expect(mocks.update).not.toHaveBeenCalled();
});

it('cancelar no marca la entrega', async () => {
  const response = await GET(request(), params());
  const reader = response.body!.getReader();
  await reader.read();
  await reader.cancel();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(mocks.update).not.toHaveBeenCalled();
});

it('HEAD responde 204 sin auditar ni leer', async () => {
  const response = await HEAD(request(), params());
  expect(response.status).toBe(204);
  expect(mocks.recordAudit).not.toHaveBeenCalled();
  expect(mocks.parts).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
});

it.each([
  ['HEAD', HEAD],
  ['GET', GET],
  ['confirm', CONFIRM],
])('%s: parte inexistente, 404; sin almacén, 503', async (_name, handler) => {
  mocks.find.mockResolvedValueOnce(null);
  expect((await handler(request(), params())).status).toBe(404);
  mocks.store.current = null;
  expect((await handler(request(), params())).status).toBe(503);
  expect(mocks.recordAudit).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it('preparar abre una parte de 500 MB', async () => {
  mocks.rpc.mockResolvedValue({ data: ID, error: null });
  mocks.open.mockResolvedValue({ id: ID, files: 2 });
  const response = await POST();
  expect(await response.json()).toEqual({ export: { id: ID, files: 2 } });
  expect(mocks.rpc).toHaveBeenCalledWith('open_media_export', {
    p_account: 'account-1',
    p_actor: 'user-1',
    p_max_bytes: 500_000_000,
  });
});

it('preparar sin nada pendiente, o sin almacén', async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: null });
  expect(await (await POST()).json()).toEqual({ export: null });
  mocks.store.current = null;
  expect((await POST()).status).toBe(503);
});

it('confirmar registra cuántos quedaron', async () => {
  mocks.rpc.mockResolvedValue({ data: 2, error: null });
  const response = await CONFIRM(request(), params());
  expect(await response.json()).toEqual({ files: 2 });
  expect(mocks.recordAudit).toHaveBeenCalledWith(
    ctx,
    'media.export_confirmed',
    {
      export_id: ID,
      files: 2,
    }
  );
});

it('confirmar algo sin entregar es un 409', async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: null });
  const response = await CONFIRM(request(), params());
  expect(response.status).toBe(409);
  expect((await response.json()).error).toBe('Download this part first');
  expect(mocks.recordAudit).not.toHaveBeenCalled();
});
