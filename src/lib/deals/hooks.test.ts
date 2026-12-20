import { beforeEach, expect, it, vi } from 'vitest';
import {
  onDealCloseUndone,
  onDealQuoting,
  onDealReopened,
  onDealWon,
} from './hooks';

const { enqueue, cancel } = vi.hoisted(() => ({
  enqueue: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock('@/lib/conversions/enqueue', () => ({
  enqueueDealConversions: enqueue,
  cancelUndoneConversions: cancel,
}));

const base = { accountId: 'empresa-a', actorUserId: 'agente-a' };

beforeEach(() => {
  enqueue.mockReset().mockResolvedValue(1);
  cancel.mockReset().mockResolvedValue(1);
});

it('una venta anota el aviso de su negocio', async () => {
  await onDealWon({ ...base, dealId: 'negocio-a' } as never);
  expect(enqueue).toHaveBeenCalledWith('empresa-a', 'negocio-a');
});

it('Cotizando anota el aviso del negocio', async () => {
  await onDealQuoting({ ...base, dealId: 'negocio-a' } as never);
  expect(enqueue).toHaveBeenCalledWith('empresa-a', 'negocio-a');
});

it('deshacer una venta cancela su aviso; deshacer una pérdida no', async () => {
  await onDealCloseUndone({
    ...base,
    transitionId: 't-1',
    action: 'won',
    dealId: 'negocio-a',
  });
  expect(cancel).toHaveBeenCalledWith('empresa-a', 't-1');
  await onDealCloseUndone({
    ...base,
    transitionId: 't-2',
    action: 'lost',
    dealId: 'negocio-a',
  });
  expect(cancel).toHaveBeenCalledTimes(1);
});

it('reabrir no toca los avisos', async () => {
  await onDealReopened({
    ...base,
    transitionId: 't-1',
    dealId: 'negocio-a',
    previousStatus: 'won',
  });
  expect(enqueue).not.toHaveBeenCalled();
  expect(cancel).not.toHaveBeenCalled();
});

it('un fallo del aviso nunca sale del enganche', async () => {
  enqueue.mockRejectedValue(new Error('base caída'));
  cancel.mockRejectedValue(new Error('base caída'));
  await expect(
    onDealWon({ ...base, dealId: 'negocio-a' } as never)
  ).resolves.toBeUndefined();
  await expect(
    onDealQuoting({ ...base, dealId: 'negocio-a' } as never)
  ).resolves.toBeUndefined();
  await expect(
    onDealCloseUndone({
      ...base,
      transitionId: 't-1',
      action: 'won',
      dealId: 'negocio-a',
    })
  ).resolves.toBeUndefined();
});
