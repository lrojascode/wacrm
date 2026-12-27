import { fireEvent, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { beforeEach, expect, it, vi } from 'vitest';

import { renderEs } from '@/components/contacts/testing';

const auth = vi.hoisted(() => ({ isOwner: true }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
const { CustomerFilesCard } = await import('./customer-files-card');
const { ExportSettings } = await import('./export-settings');

const STATE = {
  configured: true,
  enabled: true,
  files: 2,
  bytes: 4_200_000_000,
  limitBytes: 5_000_000_000,
  notSaved: 0,
};
const text = (value: string) => value.replace(/\s/g, ' ');
const request = vi.fn<typeof fetch>();
const answer = (state: object) =>
  request.mockResolvedValueOnce(Response.json({ ...STATE, ...state }));

beforeEach(() => {
  auth.isOwner = true;
  request.mockReset();
  vi.stubGlobal('fetch', request);
});

it('muestra cargando y después el uso', async () => {
  answer({});
  renderEs(<CustomerFilesCard />);
  expect(screen.getByText('Cargando…')).toBeVisible();

  const bar = await screen.findByRole('progressbar', {
    name: 'Archivos de los clientes',
  });
  expect(bar).toHaveAttribute('aria-valuemin', '0');
  expect(bar).toHaveAttribute('aria-valuemax', '100');
  expect(bar).toHaveAttribute('aria-valuenow', '84');
  expect(text(bar.getAttribute('aria-valuetext')!)).toBe(
    '4,2 GB de 5 GB · 2 archivos'
  );
  expect(screen.getByText(/4,2\sGB de 5\sGB · 2 archivos/)).toBeVisible();
  expect(screen.getByRole('switch')).toBeChecked();
  expect(screen.queryByText(/por falta de espacio/)).toBeNull();
  expect(screen.queryByText(/dejarán de abrirse/)).toBeNull();
});

it('dice lo que no se guardó y qué pasa al estar apagado', async () => {
  answer({ notSaved: 1, enabled: false });
  renderEs(<CustomerFilesCard />);
  expect(
    await screen.findByText(
      '1 archivo no se guardó este mes por falta de espacio.'
    )
  ).toBeVisible();
  expect(screen.getByText(/dejarán de abrirse/)).toBeVisible();
  expect(screen.getByRole('switch')).not.toBeChecked();
});

it.each([
  [0, '0'],
  [300, '100'],
])('con límite 0 y %d bytes la barra queda en %s', async (bytes, now) => {
  answer({ bytes, limitBytes: 0 });
  renderEs(<CustomerFilesCard />);
  expect(await screen.findByRole('progressbar')).toHaveAttribute(
    'aria-valuenow',
    now
  );
});

it('si no carga, lo dice y deja reintentar', async () => {
  request.mockResolvedValueOnce(Response.json({}, { status: 500 }));
  renderEs(<CustomerFilesCard />);
  expect(
    await screen.findByText('No se pudo cargar el uso de archivos.')
  ).toBeVisible();
  answer({});
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  expect(await screen.findByRole('progressbar')).toBeVisible();
});

it('sin almacén solo dice que no hay dónde guardarlos', async () => {
  answer({ configured: false });
  renderEs(<CustomerFilesCard />);
  expect(
    await screen.findByText(
      'Esta instalación todavía no tiene dónde guardar los archivos.'
    )
  ).toBeVisible();
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.queryByRole('switch')).toBeNull();
});

it('guarda, con el control desactivado mientras tanto', async () => {
  answer({});
  renderEs(<CustomerFilesCard />);
  const control = await screen.findByRole('switch', {
    name: 'Guardar los archivos que llegan',
  });
  let finish!: (response: Response) => void;
  request.mockReturnValueOnce(
    new Promise<Response>((resolve) => (finish = resolve))
  );
  fireEvent.click(control);
  expect(control).not.toBeChecked();
  expect(control).toHaveAttribute('aria-disabled', 'true');
  expect(request).toHaveBeenLastCalledWith(
    '/api/account/inbound-media',
    expect.objectContaining({ method: 'PUT', body: '{"enabled":false}' })
  );
  finish(Response.json({ ...STATE, enabled: false }));
  await waitFor(() =>
    expect(toast.success).toHaveBeenCalledWith('Cambios guardados')
  );
  expect(control).not.toBeChecked();
  expect(control).not.toHaveAttribute('aria-disabled', 'true');
});

it('si guardar falla, vuelve a su valor y avisa', async () => {
  answer({});
  renderEs(<CustomerFilesCard />);
  const control = await screen.findByRole('switch');
  request.mockResolvedValueOnce(Response.json({}, { status: 500 }));
  fireEvent.click(control);
  await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
  expect(control).toBeChecked();
  expect(toast.success).not.toHaveBeenCalled();
});

it('no se monta para un administrador', () => {
  auth.isOwner = false;
  renderEs(<ExportSettings />);
  expect(screen.queryByText('Archivos de los clientes')).toBeNull();
  expect(request).not.toHaveBeenCalled();
});
