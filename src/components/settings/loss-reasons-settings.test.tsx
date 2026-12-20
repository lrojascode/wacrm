import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';

const auth = vi.hoisted(() => ({ canEditSettings: true }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const { LossReasonsSettings } = await import('./loss-reasons-settings');

const reason = (id: string, label: string, archived = false) => ({
  id,
  label,
  allows_note: false,
  position: 0,
  archived_at: archived ? '2026-12-01T00:00:00Z' : null,
});

let list = [reason('r1', 'Precio'), reason('r2', 'Otro', true)];
let failWith: { status: number; code: string } | null = null;
const request = vi.fn(async (url: string, init?: RequestInit) => {
  if (init?.method && failWith) {
    return Response.json({ code: failWith.code }, { status: failWith.status });
  }
  if (init?.method) return Response.json({ reason: list[0] });
  return Response.json({ reasons: list });
});
const writes = () => request.mock.calls.filter(([, init]) => init?.method);

beforeEach(() => {
  auth.canEditSettings = true;
  list = [reason('r1', 'Precio'), reason('r2', 'Otro', true)];
  failWith = null;
  request.mockClear();
  toast.error.mockClear();
  vi.stubGlobal('fetch', request);
});

const show = async () => {
  renderEs(<LossReasonsSettings />);
  await screen.findByDisplayValue('Precio');
};

it('lista los motivos y deja añadir uno', async () => {
  await show();
  const reads = request.mock.calls.length;
  fireEvent.change(screen.getByPlaceholderText('Nuevo motivo'), {
    target: { value: 'Envío caro' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Agregar' }));
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0][0]).toBe('/api/deals/loss-reasons');
  expect(writes()[0][1]?.method).toBe('POST');
  expect(JSON.parse(String(writes()[0][1]?.body))).toEqual({
    label: 'Envío caro',
  });
  await waitFor(() =>
    expect(request.mock.calls.length).toBeGreaterThan(reads + 1)
  );
});

it('renombrar guarda al salir del campo; sin cambio no hay petición', async () => {
  await show();
  const input = screen.getByDisplayValue('Precio');
  fireEvent.blur(input);
  expect(writes()).toHaveLength(0);
  fireEvent.change(input, { target: { value: 'Precio alto' } });
  fireEvent.blur(input);
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0][0]).toBe('/api/deals/loss-reasons/r1');
  expect(writes()[0][1]?.method).toBe('PATCH');
  expect(JSON.parse(String(writes()[0][1]?.body))).toEqual({
    label: 'Precio alto',
  });
});

it('archivar y restaurar', async () => {
  await show();
  fireEvent.click(screen.getByRole('button', { name: 'Archivar Precio' }));
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(JSON.parse(String(writes()[0][1]?.body))).toEqual({ archived: true });
  fireEvent.click(screen.getByRole('button', { name: 'Restaurar Otro' }));
  await waitFor(() => expect(writes()).toHaveLength(2));
  expect(writes()[1][0]).toBe('/api/deals/loss-reasons/r2');
  expect(JSON.parse(String(writes()[1][1]?.body))).toEqual({ archived: false });
});

it('un nombre repetido se explica', async () => {
  await show();
  failWith = { status: 409, code: 'duplicate' };
  fireEvent.change(screen.getByPlaceholderText('Nuevo motivo'), {
    target: { value: 'Precio' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Agregar' }));
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(
      'Ya existe un motivo con ese nombre'
    )
  );
});

it('quien no administra solo lee', async () => {
  auth.canEditSettings = false;
  renderEs(<LossReasonsSettings />);
  await screen.findByText('Precio');
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Agregar' })).toBeNull();
  expect(screen.queryByRole('button', { name: /Archivar/ })).toBeNull();
  expect(
    screen.getByText('Solo los administradores pueden cambiar los motivos.')
  ).toBeTruthy();
});
