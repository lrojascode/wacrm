import { beforeEach, expect, it, vi } from 'vitest';
import { closeDealAsWon, dealResponse, undoDealClose } from './transitions';
const { rpc, won, undone } = vi.hoisted(() => ({
  rpc: vi.fn(),
  won: vi.fn(),
  undone: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ rpc }) }));
vi.mock('./hooks', () => ({
  onDealWon: won,
  onDealCloseUndone: undone,
  onDealQuoting: vi.fn(),
  onDealReopened: vi.fn(),
}));
const actor = { accountId: 'empresa-a', userId: 'agente-a' };
const input = {
  contactId: 'contacto-a',
  expectedDealId: null,
  requestId: 'petición-a',
  source: 'chat',
  value: '150.50',
} as const;
const result = {
  ok: true,
  replayed: false,
  action: 'won',
  transition_id: 'transición-a',
  created: true,
  undo_until: '2026-12-01T00:00:15Z',
  is_new_customer: true,
  deal: {
    id: 'venta-a',
    contact_id: 'contacto-a',
    value: 150.5,
    currency: 'pen',
    closed_at: '2026-12-01T00:00:00Z',
  },
};
beforeEach(() => vi.resetAllMocks());
it('un cierre nuevo llama una vez al enganche, una repetición no', async () => {
  rpc
    .mockResolvedValueOnce({ data: result })
    .mockResolvedValueOnce({ data: { ...result, replayed: true } });
  await closeDealAsWon(actor, input);
  await closeDealAsWon(actor, input);
  expect(rpc).toHaveBeenCalledWith(
    'deal_close',
    expect.objectContaining({ p_account: actor.accountId, p_value: '150.50' })
  );
  expect(won).toHaveBeenCalledOnce();
  expect(won).toHaveBeenCalledWith(
    expect.objectContaining({
      value: 150.5,
      currency: 'PEN',
      transitionId: result.transition_id,
    })
  );
});
it('un fallo en el enganche no pierde la venta y una venta reciente informa del conflicto', async () => {
  won.mockRejectedValue(new Error('fallo simulado'));
  rpc.mockResolvedValueOnce({ data: result }).mockResolvedValueOnce({
    data: {
      ok: false,
      error: 'recent_sale',
      deal_id: 'venta-a',
      value: 150.5,
      currency: 'PEN',
    },
  });
  expect((await closeDealAsWon(actor, input)).ok).toBe(true);
  const response = dealResponse(await closeDealAsWon(actor, input));
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    code: 'recent_sale',
    recent: { deal_id: 'venta-a' },
  });
});
it('el enganche de deshacer recibe un negocio nulo si se retiró la venta nueva', async () => {
  rpc.mockResolvedValue({ data: { ...result, undone: true, deal: null } });
  await undoDealClose(actor, result.transition_id);
  expect(undone).toHaveBeenCalledWith(
    expect.objectContaining({ action: 'won', dealId: null })
  );
});
