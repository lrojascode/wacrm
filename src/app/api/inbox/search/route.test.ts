import { beforeEach, expect, it, vi } from 'vitest';
import { __resetRateLimitForTests } from '@/lib/rate-limit';
import { POST } from './route';
const { requireRole, permission, rpc, scoped } = vi.hoisted(() => ({
  requireRole: vi.fn(),
  permission: vi.fn(),
  rpc: vi.fn(),
  scoped: vi.fn(),
}));
vi.mock('@/lib/auth/account', () => ({
  requireRole,
  toErrorResponse: () => Response.json({}, { status: 403 }),
}));
vi.mock('@/lib/auth/permissions-server', () => ({
  assertAccountPermission: permission,
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdminTyped: () => ({ rpc }),
}));
const id = '12345678-1234-1234-1234-123456781234';
const at = '2026-12-01T12:30:59.123456+00:00';
function search(body: unknown) {
  return POST(
    new Request('http://local.test/api/inbox/search', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  __resetRateLimitForTests();
  const builder = {
    select: vi.fn().mockReturnThis(),
    eq: scoped.mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: { id }, error: null }),
  };
  requireRole.mockResolvedValue({
    accountId: 'empresa-a',
    userId: 'agente',
    supabase: { from: () => builder },
  });
  rpc.mockResolvedValue({ data: [], error: null });
});
it('envía a SQL la empresa de la sesión y conserva los microsegundos', async () => {
  const response = await search({
    q: '  precio  ',
    conversation: id,
    cursor: { at, id },
    accountId: 'empresa-b',
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(permission).toHaveBeenCalledWith(
    expect.anything(),
    'conversations.read'
  );
  expect(scoped).toHaveBeenCalledWith('account_id', 'empresa-a');
  expect(rpc).toHaveBeenCalledWith(
    'search_messages',
    expect.objectContaining({
      p_account_id: 'empresa-a',
      p_query: 'precio',
      p_cursor_at: at,
      p_cursor_id: id,
    })
  );
});
it('rechaza un cursor incompleto antes de consultar', async () => {
  const response = await search({ q: 'precio', cursor: { at } });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: 'invalid_cursor' });
  expect(rpc).not.toHaveBeenCalled();
});
it('traduce una consulta cancelada y no expone el error de base', async () => {
  rpc.mockResolvedValue({
    error: { code: '57014', message: 'detalle privado' },
  });
  const response = await search({ q: 'precio' });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    code: 'search_timeout',
    error: 'Search timed out',
  });
});
