import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ForbiddenError } from '@/lib/auth/account';
import { PATCH } from './route';

const { requireRole, rateLimit, update, eq, select, maybeSingle } = vi.hoisted(
  () => ({
    requireRole: vi.fn(),
    rateLimit: vi.fn(),
    update: vi.fn(),
    eq: vi.fn(),
    select: vi.fn(),
    maybeSingle: vi.fn(),
  })
);

vi.mock('@/lib/auth/account', () => {
  class ForbiddenError extends Error {}
  return {
    ForbiddenError,
    requireRole,
    toErrorResponse: (err: unknown) =>
      Response.json(
        { error: 'error' },
        { status: err instanceof ForbiddenError ? 403 : 500 }
      ),
  };
});
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: rateLimit,
  rateLimitResponse: () =>
    Response.json({ error: 'slow down' }, { status: 429 }),
  RATE_LIMITS: { adminAction: {} },
}));

const ID = '22222222-2222-4222-8222-222222222222';
const query = { update, eq, select, maybeSingle };
const from = vi.fn(() => query);

function patch(body: unknown, id = ID) {
  return PATCH(
    new Request(`http://localhost/api/ads/accounts/${id}`, {
      method: 'PATCH',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );
}

const saved = () => update.mock.calls[0][0].campaign_name_prefix;

beforeEach(() => {
  vi.resetAllMocks();
  from.mockImplementation(() => query);
  for (const step of [update, eq, select]) step.mockReturnValue(query);
  maybeSingle.mockResolvedValue({ data: { id: ID }, error: null });
  rateLimit.mockReturnValue({ success: true });
  requireRole.mockResolvedValue({
    accountId: 'empresa-a',
    userId: 'propietario-a',
    supabase: { from },
  });
});

describe('PATCH /api/ads/accounts/[id]', () => {
  it('guarda el prefijo recortado, solo en la cuenta de Meta de la empresa de la sesión', async () => {
    const response = await patch({
      campaignNamePrefix: '  VENTAS-  ',
      account_id: 'empresa-b',
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ adAccount: { id: ID } });
    expect(requireRole).toHaveBeenCalledWith('owner');
    expect(from).toHaveBeenCalledWith('ad_accounts');
    expect(saved()).toBe('VENTAS-');
    expect(eq.mock.calls).toEqual([
      ['id', ID],
      ['account_id', 'empresa-a'],
      ['platform', 'meta'],
    ]);
    expect(select.mock.calls[0][0]).toContain('campaign_name_prefix');
    expect(select.mock.calls[0][0]).not.toContain('token_encrypted');
  });

  it.each([null, '', '   '])('borra el prefijo con %j', async (value) => {
    expect((await patch({ campaignNamePrefix: value })).status).toBe(200);
    expect(saved()).toBeNull();
  });

  it('admite 60 caracteres', async () => {
    expect(
      (await patch({ campaignNamePrefix: ` ${'a'.repeat(60)} ` })).status
    ).toBe(200);
  });

  it.each([
    ['61 caracteres', { campaignNamePrefix: 'a'.repeat(61) }],
    ['un número', { campaignNamePrefix: 5 }],
    ['una lista', { campaignNamePrefix: ['VENTAS-'] }],
    ['sin el campo', {}],
    ['un cuerpo que no es JSON', 'x'],
    ['un cuerpo nulo', null],
  ])('responde 400 con %s', async (_name, body) => {
    expect((await patch(body)).status).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });

  it('responde 404 con un id no válido sin consultar', async () => {
    expect(
      (await patch({ campaignNamePrefix: null }, 'no-es-uuid')).status
    ).toBe(404);
    expect(from).not.toHaveBeenCalled();
  });

  it('responde 404 si la cuenta no existe, es de otra empresa o no es de Meta', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });
    expect((await patch({ campaignNamePrefix: 'VENTAS-' })).status).toBe(404);
  });

  it('responde 500 si la base falla', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    maybeSingle.mockResolvedValue({ data: null, error: { message: 'fallo' } });
    expect((await patch({ campaignNamePrefix: 'VENTAS-' })).status).toBe(500);
  });

  it('rechaza a quien no es propietario', async () => {
    requireRole.mockRejectedValue(new ForbiddenError('no'));
    expect((await patch({ campaignNamePrefix: 'VENTAS-' })).status).toBe(403);
    expect(from).not.toHaveBeenCalled();
  });

  it('respeta el límite de peticiones', async () => {
    rateLimit.mockReturnValue({ success: false });
    expect((await patch({ campaignNamePrefix: 'VENTAS-' })).status).toBe(429);
    expect(from).not.toHaveBeenCalled();
  });
});
