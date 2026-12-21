import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import type { Deal } from '@/types';
import { DealTransitionDialog } from './deal-transition-dialog';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc }) }));

afterEach(() => {
  vi.unstubAllGlobals();
  rpc.mockReset();
});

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

const quotedDeal = {
  id: 'negocio',
  title: 'Pedido',
  currency: 'PEN',
  value: 120,
} as Deal;
const showWon = () =>
  renderEs(
    <DealTransitionDialog
      transition={{ action: 'won', source: 'board', deal: quotedDeal }}
      stages={[]}
      onClose={vi.fn()}
      onChanged={vi.fn()}
    />
  );

it('precarga los productos de las cotizaciones aceptadas', async () => {
  rpc.mockResolvedValue({ data: '2 × Polo básico M', error: null });
  showWon();
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: /Productos/ })).toHaveValue(
      '2 × Polo básico M'
    )
  );
  expect(rpc).toHaveBeenCalledWith('quote_products_note', {
    p_deal: 'negocio',
  });
});

it('no pisa lo que la persona ya escribió', async () => {
  let answer: (value: unknown) => void = () => {};
  rpc.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  showWon();
  const field = screen.getByRole('textbox', { name: /Productos/ });
  fireEvent.change(field, { target: { value: 'Lo mío' } });
  answer({ data: '2 × Polo básico M', error: null });
  await Promise.resolve();
  await Promise.resolve();
  expect(field).toHaveValue('Lo mío');
});
