import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';

const auth = vi.hoisted(() => ({
  accountId: 'empresa-a',
  canEditSettings: true,
}));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const { BusinessHoursSettings } = await import('./business-hours-settings');

const ALWAYS = Object.fromEntries(
  ['1', '2', '3', '4', '5', '6', '7'].map((day) => [
    day,
    [{ from: '00:00', to: '24:00' }],
  ])
);

function hours(overrides: Record<string, unknown> = {}) {
  return {
    configured: true,
    time_zone: 'UTC',
    away_enabled: true,
    schedule: ALWAYS,
    away_message: 'Volvemos {{proxima_apertura}}.',
    pause: null,
    suggested_from_calls: false,
    ai_auto_reply: false,
    auto_responder: null,
    ...overrides,
  };
}

const paused = () =>
  hours({
    pause: {
      from: new Date(Date.now() - 60_000).toISOString(),
      until: new Date(Date.now() + 2 * 86_400_000).toISOString(),
    },
  });

let current = hours();
const request = vi.fn(async (url: string, init?: RequestInit) => {
  if (url === '/api/business-hours/pause' && init?.method === 'PUT') {
    const { until } = JSON.parse(String(init.body)) as { until: string | null };
    current = until ? paused() : hours();
    return Response.json(current);
  }
  return Response.json(current);
});

beforeEach(() => {
  auth.canEditSettings = true;
  current = hours();
  request.mockClear();
  toast.success.mockClear();
  toast.error.mockClear();
  vi.stubGlobal('fetch', request);
});

const show = async () => {
  renderEs(<BusinessHoursSettings onOpenTimeZone={() => {}} />);
  await screen.findByText('Cierre temporal');
};
const pauseCalls = () =>
  request.mock.calls.filter(([url]) => url === '/api/business-hours/pause');

it('con un cierre temporal la línea de estado lo dice y se puede reabrir', async () => {
  current = paused();
  await show();
  expect(
    screen
      .getAllByRole('status')
      .some((node) => node.textContent?.startsWith('Cerrado temporalmente'))
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Reabrir ahora' }));
  await waitFor(() => expect(pauseCalls()).toHaveLength(1));
  expect(pauseCalls()[0][1]).toEqual(
    expect.objectContaining({ method: 'PUT', body: '{"until":null}' })
  );
  expect(
    await screen.findByRole('button', { name: 'Cerrar desde ahora' })
  ).toBeVisible();
  expect(toast.success).toHaveBeenCalledWith('Cierre temporal guardado.');
});

it('sin cierre, elegir una fecha y cerrar envía la fecha en ISO', async () => {
  await show();
  fireEvent.change(screen.getByLabelText('Cerrado hasta'), {
    target: { value: '2099-01-10T09:30' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar desde ahora' }));
  await waitFor(() => expect(pauseCalls()).toHaveLength(1));
  expect(JSON.parse(String(pauseCalls()[0][1]?.body))).toEqual({
    until: '2099-01-10T09:30:00.000Z',
  });
});

it('el botón de cerrar está deshabilitado con el campo vacío', async () => {
  await show();
  expect(
    screen.getByRole('button', { name: 'Cerrar desde ahora' })
  ).toBeDisabled();
});

it('una fecha rechazada muestra el aviso', async () => {
  request.mockImplementation(async (url: string) =>
    url === '/api/business-hours/pause'
      ? Response.json(
          { error: 'Invalid date', code: 'invalid_until' },
          { status: 400 }
        )
      : Response.json(current)
  );
  await show();
  fireEvent.change(screen.getByLabelText('Cerrado hasta'), {
    target: { value: '2099-01-10T09:30' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar desde ahora' }));
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(
      'Elige una fecha futura, como máximo a 60 días.'
    )
  );
});

it('sin horario guardado no aparece la tarjeta', async () => {
  current = hours({ configured: false });
  renderEs(<BusinessHoursSettings onOpenTimeZone={() => {}} />);
  await screen.findByText('Horario semanal');
  expect(screen.queryByText('Cierre temporal')).toBeNull();
});

it('quien no puede editar la ve sin poder cambiarla', async () => {
  auth.canEditSettings = false;
  await show();
  expect(screen.getByLabelText('Cerrado hasta')).toBeDisabled();
  expect(
    screen.getByRole('button', { name: 'Cerrar desde ahora' })
  ).toBeDisabled();
});
