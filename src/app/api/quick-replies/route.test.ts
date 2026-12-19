import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const { requireRole, rpc, single } = vi.hoisted(() => ({
  requireRole: vi.fn(),
  rpc: vi.fn(),
  single: vi.fn(),
}));
vi.mock('@/lib/auth/account', () => ({
  requireRole,
  toErrorResponse: () => Response.json({ error: 'Forbidden' }, { status: 403 }),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ rpc }) }));

function create(body: unknown) {
  return POST(
    new Request('http://app.example.invalid/api/quick-replies', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  requireRole.mockResolvedValue({ accountId: 'empresa-a', userId: 'agente-a' });
  rpc.mockReturnValue({ single });
});

describe('API de respuestas rápidas', () => {
  it('usa la empresa de la sesión al crear y devuelve el atajo guardado', async () => {
    const row = { title: 'saludo-inicial', shortcut: 'saludo-inicial' };
    single.mockResolvedValue({ data: row, error: null });

    const response = await create({
      shortcut: 'Salúdo inicial',
      content_text: 'Hola',
      account_id: 'empresa-b',
    });

    expect(requireRole).toHaveBeenCalledWith('agent');
    expect(rpc).toHaveBeenCalledWith('create_quick_reply', {
      p_account: 'empresa-a',
      p_user: 'agente-a',
      p_title: 'saludo-inicial',
      p_kind: 'text',
      p_content: 'Hola',
      p_shortcut: 'saludo-inicial',
      p_payload: undefined,
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ quick_reply: row });
  });

  it('comprueba el permiso antes de guardar', async () => {
    requireRole.mockRejectedValue(new Error('Forbidden'));
    const response = await create({ title: 'Hola', content_text: 'Hola' });
    expect(response.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    [{ code: '23505', message: 'unique_violation' }, 'shortcut_taken'],
    [{ code: 'P0001', message: 'quick_reply_limit' }, 'quick_reply_limit'],
  ])('explica el conflicto al guardar', async (error, code) => {
    single.mockResolvedValue({ data: null, error });
    const response = await create({
      title: 'Hola',
      shortcut: 'hola',
      content_text: 'Hola',
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code });
  });
});
