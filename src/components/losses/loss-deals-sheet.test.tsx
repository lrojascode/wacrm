import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import { LossDealsSheet } from './loss-deals-sheet';
import { json, makeDeal } from './testing';

const fetchMock = vi.fn();
const urls = () => fetchMock.mock.calls.map(([url]) => String(url));
const SEARCH = 'from=2026-12-01&to=2026-12-07';

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

const show = (
  open = { dim: 'reason' as const, key: 'none', name: 'Sin motivo' }
) =>
  renderEs(
    <LossDealsSheet
      open={open}
      search={SEARCH}
      currency="PEN"
      onClose={vi.fn()}
    />
  );

it('pide la lista de la fila con su dimensión y su clave', async () => {
  fetchMock.mockResolvedValue(json({ total: 1, rows: [makeDeal(1)] }));
  show();
  await screen.findByText('Negocio sintético 1');
  expect(urls()[0]).toBe(
    `/api/reports/losses/deals?${SEARCH}&dim=reason&key=none&limit=50&offset=0`
  );
});

it('cada negocio enlaza a su chat', async () => {
  fetchMock.mockResolvedValue(
    json({
      total: 2,
      rows: [
        makeDeal(1, { conversation_id: 'c1', contact: 'Cliente sintético' }),
        makeDeal(2),
      ],
    })
  );
  show();
  const link = await screen.findByRole('link', {
    name: 'Abrir el chat de Cliente sintético',
  });
  expect(link.getAttribute('href')).toBe('/inbox/c1');
  expect(screen.getByText('Sin chat')).toBeTruthy();
});

it('Ver más pide la página siguiente', async () => {
  fetchMock
    .mockResolvedValueOnce(
      json({
        total: 60,
        rows: Array.from({ length: 50 }, (_, n) => makeDeal(n)),
      })
    )
    .mockResolvedValueOnce(
      json({
        total: 60,
        rows: Array.from({ length: 10 }, (_, n) => makeDeal(50 + n)),
      })
    );
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Ver más' }));
  await waitFor(() => expect(urls()).toHaveLength(2));
  expect(urls()[1]).toContain('offset=50');
  await screen.findByText('Negocio sintético 59');
});

it('un fallo se dice y se puede reintentar', async () => {
  fetchMock
    .mockResolvedValueOnce(json({ error: 'x' }, 500))
    .mockResolvedValueOnce(json({ total: 1, rows: [makeDeal(1)] }));
  show();
  await screen.findByText('No se pudieron cargar los negocios.');
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  await screen.findByText('Negocio sintético 1');
  expect(urls()).toHaveLength(2);
});
