import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import type { Quote } from '@/lib/quotes/types';

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}));
vi.mock('sonner', () => ({ toast }));
const { AcceptQuoteDialog } = await import('./accept-quote-dialog');

const quote = {
  id: 'q1',
  number: 42,
  status: 'sent',
  currency: 'PEN',
  total: 120,
  doc_settings: {
    valid_until_local: '2020-01-01T10:30',
    validity_unit: 'days',
  },
} as unknown as Quote;

const fetchMock = vi.fn();
const onClose = vi.fn();
const onDone = vi.fn();

function show(expired = false) {
  return renderEs(
    <AcceptQuoteDialog
      quote={quote}
      contactName="Ana"
      expired={expired}
      onClose={onClose}
      onDone={onDone}
    />
  );
}
const reply = (deal: Record<string, unknown>) =>
  Response.json({ quote: { id: 'q1' }, deal, products_note: null });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetchMock);
});

it('una vencida avisa y deja aceptar', async () => {
  fetchMock.mockResolvedValue(reply({ deal: 'created' }));
  show(true);
  expect(
    screen.getByText(
      'Esta cotización venció el 01/01/2020. Puedes aceptarla igualmente.'
    )
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Marcar aceptada' }));
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  expect(fetchMock.mock.calls[0][0]).toBe('/api/quotes/q1/accept');
  expect(fetchMock.mock.calls[0][1].method).toBe('POST');
});

it('una vigente no muestra el aviso de vencida', () => {
  show(false);
  expect(screen.queryByText(/venció el/)).toBeNull();
  expect(screen.getByText(/Ana/)).toBeTruthy();
});

it('el botón se deshabilita mientras guarda', async () => {
  let release: (value: Response) => void = () => {};
  fetchMock.mockReturnValue(new Promise<Response>((r) => (release = r)));
  show();
  const confirm = screen.getByRole('button', { name: 'Marcar aceptada' });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /Guardando/ })).toHaveProperty(
      'disabled',
      true
    )
  );
  expect(fetchMock).toHaveBeenCalledOnce();
  release(reply({ deal: 'created' }));
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
});

it.each([
  [
    'created',
    { deal: 'created' },
    'success',
    'Cotización aceptada. Se creó un negocio con su monto.',
  ],
  [
    'updated',
    { deal: 'updated', deal_value: 120 },
    'success',
    /^Cotización aceptada\. El negocio quedó en .*120/,
  ],
  [
    'currency_mismatch',
    { deal: 'currency_mismatch' },
    'warning',
    'Cotización aceptada. El negocio abierto está en otra moneda: corrige su monto a mano.',
  ],
  [
    'no_pipeline',
    { deal: 'no_pipeline' },
    'warning',
    'Cotización aceptada. No hay ningún embudo donde crear el negocio.',
  ],
  [
    'no_contact',
    { deal: 'no_contact' },
    'warning',
    'Cotización aceptada. Su contacto ya no existe, así que no se enlazó a ningún negocio.',
  ],
] as const)(
  'cada resultado muestra su aviso: %s',
  async (_n, deal, kind, text) => {
    fetchMock.mockResolvedValue(reply(deal));
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Marcar aceptada' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(toast[kind]).toHaveBeenCalledOnce();
    const message = toast[kind].mock.calls[0][0] as string;
    if (typeof text === 'string') expect(message).toBe(text);
    else expect(message).toMatch(text);
  }
);

it('un error no cierra ni recarga, y muestra su texto', async () => {
  fetchMock.mockResolvedValue(
    Response.json({ code: 'quote_not_sent' }, { status: 409 })
  );
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Marcar aceptada' }));
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(
      'Solo se puede aceptar una cotización enviada.'
    )
  );
  expect(onDone).not.toHaveBeenCalled();
  expect(
    screen.getByRole('button', { name: 'Marcar aceptada' })
  ).toHaveProperty('disabled', false);
});

it('Cancelar cierra sin llamar a la ruta', () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
  expect(onClose).toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});
