import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import type { Deal } from '@/types';
import { DealTransitionDialog } from './deal-transition-dialog';

afterEach(() => vi.unstubAllGlobals());

it('valida el monto y envía un cierre explícito al servidor', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(Response.json({ transition_id: 'transicion' }));
  vi.stubGlobal('fetch', fetcher);
  const deal = {
    id: 'negocio',
    title: 'Negocio sintético',
    currency: 'PEN',
  } as Deal;
  const onChanged = vi.fn();
  renderEs(
    <DealTransitionDialog
      transition={{ action: 'won', source: 'board', deal }}
      stages={[]}
      onClose={vi.fn()}
      onChanged={onChanged}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar venta' }));
  expect(screen.getByRole('alert')).toHaveTextContent('mayor que 0');
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox', { name: /Monto total/ }), {
    target: { value: '1,500.50' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar venta' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  expect(fetcher.mock.calls[0][0]).toBe('/api/deals/won');
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({
    deal_id: 'negocio',
    source: 'board',
    value: '1500.50',
  });
});

const sold = (status: string) =>
  Response.json({
    events: [{ id: 'e', event_name: 'Purchase', status, reason: null }],
  });
const wonDeal = {
  id: 'negocio',
  title: 'Pedido',
  currency: 'PEN',
  status: 'won',
} as Deal;

it('al reabrir, avisa si la venta ya se envió', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sold('sent')));
  renderEs(
    <DealTransitionDialog
      transition={{ action: 'reopen', source: 'form', deal: wonDeal }}
      stages={[]}
      onClose={vi.fn()}
      onChanged={vi.fn()}
    />
  );
  expect(await screen.findByRole('note')).toHaveTextContent(
    'Esta venta ya se envió a Meta'
  );
});

it('al reabrir, no avisa si no se envió', async () => {
  const fetcher = vi.fn().mockResolvedValue(sold('skipped'));
  vi.stubGlobal('fetch', fetcher);
  renderEs(
    <DealTransitionDialog
      transition={{ action: 'reopen', source: 'form', deal: wonDeal }}
      stages={[]}
      onClose={vi.fn()}
      onChanged={vi.fn()}
    />
  );
  await waitFor(() => expect(fetcher).toHaveBeenCalled());
  expect(screen.queryByRole('note')).toBeNull();
});
