import { beforeEach, expect, it, vi } from 'vitest';
import { __resetRateLimitForTests } from '@/lib/rate-limit';
import { POST } from './route';
const { auth, permission, anchor, heartbeat, count, insert, chat, filter } =
  vi.hoisted(() => ({
    auth: vi.fn(),
    permission: vi.fn(),
    anchor: vi.fn(),
    heartbeat: vi.fn(),
    count: vi.fn(),
    insert: vi.fn(),
    chat: vi.fn(),
    filter: vi.fn(),
  }));
vi.mock('@/lib/auth/account', () => ({
  requireRole: auth,
  toErrorResponse: () => Response.json({}, { status: 403 }),
}));
vi.mock('@/lib/auth/permissions-server', () => ({
  assertAccountPermission: permission,
}));
vi.mock('@/lib/scheduled-messages/scheduler', () => ({
  schedulerRunning: heartbeat,
}));
vi.mock('@/lib/scheduled-messages/store', () => ({
  lastCustomerMessageAt: anchor,
  countOpen: count,
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdminTyped: () => ({ from: () => ({ insert }) }),
}));

const conversation = '00000000-0000-4000-8000-000000000001';
function create() {
  return POST(
    new Request('http://local.test/api/scheduled-messages', {
      method: 'POST',
      body: JSON.stringify({
        conversation_id: conversation,
        scheduled_at: new Date(Date.now() + 3600_000).toISOString(),
        content_text: ' Hola ',
        account_id: 'empresa-b',
      }),
    })
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  __resetRateLimitForTests();
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: filter.mockReturnThis(),
    maybeSingle: chat,
  };
  auth.mockResolvedValue({
    accountId: 'empresa-a',
    userId: 'agente-a',
    supabase: { from: () => query },
  });
  chat.mockResolvedValue({ data: { id: conversation } });
  heartbeat.mockResolvedValue(true);
  anchor.mockResolvedValue(new Date().toISOString());
  count.mockResolvedValue([0, 0]);
  insert.mockReturnValue({
    select: () => ({ single: async () => ({ data: { id: 'programado-a' } }) }),
  });
});
it('guarda el texto en la empresa autorizada y toma el ancla de su chat', async () => {
  const response = await create();
  expect(response.status).toBe(201);
  expect(filter).toHaveBeenCalledWith('account_id', 'empresa-a');
  expect(anchor).toHaveBeenCalledWith('empresa-a', conversation);
  expect(insert).toHaveBeenCalledWith(
    expect.objectContaining({
      account_id: 'empresa-a',
      conversation_id: conversation,
      content_text: 'Hola',
      cancel_on_reply: true,
    })
  );
});
it('si no hay chat propio o no ha ejecutado el cron, no guarda', async () => {
  chat.mockResolvedValueOnce({ data: null });
  expect((await create()).status).toBe(404);
  heartbeat.mockResolvedValueOnce(false);
  const unavailable = await create();
  expect(unavailable.status).toBe(503);
  expect(await unavailable.json()).toMatchObject({
    code: 'scheduler_unavailable',
  });
  expect(anchor).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
});
it('respeta el límite de mensajes pendientes por chat', async () => {
  count.mockResolvedValueOnce([3, 3]);
  const response = await create();
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: 'limit_conversation' });
  expect(insert).not.toHaveBeenCalled();
});
