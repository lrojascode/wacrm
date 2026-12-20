import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { renderEs } from '@/components/contacts/testing';
import type { ConversionLogItem } from '@/lib/conversions/types';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { ConversionLog } = await import('./conversion-log');

let n = 0;
const item = (over: Partial<ConversionLogItem> = {}): ConversionLogItem => ({
  id: `e${++n}`,
  destination: 'meta',
  event_name: 'Purchase',
  status: 'sent',
  reason: null,
  detail: null,
  value: 150.5,
  currency: 'PEN',
  is_new_customer: true,
  occurred_at: '2026-06-10T12:00:00Z',
  created_at: '2026-06-10T12:00:01Z',
  sent_at: '2026-06-10T12:01:00Z',
  attempts: 1,
  next_attempt_at: '2026-06-10T12:00:00Z',
  deadline_at: '2026-06-17T12:00:00Z',
  test_event: false,
  window_days: 7,
  http_status: null,
  error_code: null,
  error_subcode: null,
  provider_trace: null,
  request_body: null,
  response_body: null,
  retried_at: null,
  deal_id: 'd',
  deal_title: 'Pedido sintético',
  ad_headline: 'Promo sintética',
  ad_occurred_at: '2026-06-09T12:00:00Z',
  can_retry: false,
  ...over,
});

let pages: Record<
  string,
  { events: ConversionLogItem[]; next_cursor: string | null }
>;
let retryAnswer: Response;
const urls: string[] = [];

beforeEach(() => {
  n = 0;
  urls.length = 0;
  toast.success.mockClear();
  toast.error.mockClear();
  pages = { '': { events: [], next_cursor: null } };
  retryAnswer = Response.json({ ok: true });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      urls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.includes('/retry')) return retryAnswer;
      const query = url.split('?')[1] ?? '';
      return Response.json(pages[query] ?? pages['']);
    })
  );
});

it('lista vacía', async () => {
  renderEs(<ConversionLog onRetried={vi.fn()} />);
  expect(await screen.findByText('Todavía no hay envíos.')).toBeVisible();
});

it('una fila de cada estado, con su motivo', async () => {
  pages[''] = {
    events: [
      item({ status: 'sent' }),
      item({ status: 'skipped', reason: 'no_ad', sent_at: null }),
      item({ status: 'failed', reason: 'token_invalid', sent_at: null }),
      item({ status: 'pending', attempts: 2, sent_at: null }),
      item({ status: 'unknown', reason: 'no_response', sent_at: null }),
      item({ status: 'cancelled', reason: 'undone', sent_at: null }),
    ],
    next_cursor: null,
  };
  renderEs(<ConversionLog onRetried={vi.fn()} />);
  await screen.findAllByText('Pedido sintético');
  const table = screen.getByRole('table');
  for (const text of [
    'Enviado',
    'No enviado',
    'Fallido',
    'Pendiente',
    'Sin confirmar',
    'Deshecho',
  ])
    expect(within(table).getByText(text)).toBeVisible();
  expect(screen.getByText('el contacto no llegó por un anuncio')).toBeVisible();
  expect(screen.getByText('Meta no aceptó el token')).toBeVisible();
  expect(screen.getAllByText('Promo sintética')).toHaveLength(6);
});

it('cambiar el filtro vuelve a pedir con el estado', async () => {
  renderEs(<ConversionLog onRetried={vi.fn()} />);
  await screen.findByText('Todavía no hay envíos.');
  fireEvent.change(screen.getByLabelText('Estado'), {
    target: { value: 'failed' },
  });
  await waitFor(() =>
    expect(urls).toContain('GET /api/conversions/events?status=failed')
  );
  expect(await screen.findByText('Ningún envío con ese filtro.')).toBeVisible();
});

it('«Detalle» enseña el cuerpo', async () => {
  pages[''] = {
    events: [
      item({
        request_body: { data: [{ event_name: 'Purchase' }] },
        error_code: 190,
        provider_trace: 'TRAZA1',
      }),
    ],
    next_cursor: null,
  };
  renderEs(<ConversionLog onRetried={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Detalle' }));
  expect(screen.getByText(/"event_name": "Purchase"/)).toBeVisible();
  expect(screen.getByText('Código de error: 190')).toBeVisible();
  expect(screen.getByText('Referencia para soporte: TRAZA1')).toBeVisible();
});

it('«Reintentar» llama a la ruta y avisa', async () => {
  pages[''] = {
    events: [
      item({
        status: 'failed',
        reason: 'rejected',
        sent_at: null,
        can_retry: true,
      }),
    ],
    next_cursor: null,
  };
  const onRetried = vi.fn();
  renderEs(<ConversionLog onRetried={onRetried} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
  await waitFor(() => expect(onRetried).toHaveBeenCalledOnce());
  expect(urls).toContain('POST /api/conversions/events/e1/retry');
  expect(toast.success).toHaveBeenCalledWith(
    'En cola: saldrá en menos de un minuto.'
  );
});

it('«Reenviar de todos modos» pide confirmar con monto y fecha', async () => {
  pages[''] = {
    events: [
      item({
        status: 'unknown',
        reason: 'no_response',
        sent_at: null,
        can_retry: true,
      }),
    ],
    next_cursor: null,
  };
  const onRetried = vi.fn();
  renderEs(<ConversionLog onRetried={onRetried} />);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Reenviar de todos modos' })
  );
  expect(await screen.findByText('¿Reenviar esta venta?')).toBeVisible();
  expect(
    screen.getByText(/una compra de PEN 151 del 10 jun 2026/)
  ).toBeVisible();
  expect(urls.some((u) => u.includes('/retry'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Reenviar' }));
  await waitFor(() => expect(onRetried).toHaveBeenCalledOnce());
  expect(urls).toContain('POST /api/conversions/events/e1/retry');
});

it('un 409 «expired» enseña su texto', async () => {
  pages[''] = {
    events: [
      item({
        status: 'failed',
        reason: 'rejected',
        sent_at: null,
        can_retry: true,
      }),
    ],
    next_cursor: null,
  };
  retryAnswer = Response.json({ code: 'expired' }, { status: 409 });
  renderEs(<ConversionLog onRetried={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(
      'Ya pasaron 7 días desde la venta: no se aceptaría.'
    )
  );
});

it('«Cargar más» añade filas', async () => {
  pages[''] = { events: [item({ deal_title: 'Primero' })], next_cursor: 'c1' };
  pages['cursor=c1'] = {
    events: [item({ deal_title: 'Segundo' })],
    next_cursor: null,
  };
  renderEs(<ConversionLog onRetried={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Cargar más' }));
  expect(await screen.findByText('Segundo')).toBeVisible();
  expect(screen.getByText('Primero')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Cargar más' })).toBeNull();
});
