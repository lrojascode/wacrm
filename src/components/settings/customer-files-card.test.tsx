import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  exportable: { files: 2, bytes: 4_200_000_000 },
  exported: { files: 0, bytes: 0 },
  open: null,
  whenFull: 'release_exported',
};
const PART = {
  id: '00000000-0000-4000-8000-000000000001',
  files: 2,
  bytes: 300_000_000,
  from: '2026-11-01T15:00:00+00:00',
  to: '2026-12-02T15:00:00+00:00',
  delivered: false,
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

describe('descarga por partes', () => {
  const POLL = 5_000;
  const click = vi.fn();
  let links: string[];

  beforeEach(() => {
    links = [];
    click.mockReset();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      links.push(
        `${this.getAttribute('href')} ${this.hasAttribute('download')}`
      );
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
  });

  const visibility = (value: 'visible' | 'hidden') => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value,
    });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const pass = (ms: number) =>
    act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const button = (name: string) => screen.getByRole('button', { name });

  it('prepara, descarga, espera, confirma y pasa a la siguiente', async () => {
    answer({});
    renderEs(<CustomerFilesCard />);
    expect(await screen.findByText(/4,2\sGB sin descargar/)).toBeVisible();

    request.mockResolvedValueOnce(Response.json({ export: PART }));
    fireEvent.click(button('Preparar descarga'));
    expect(
      await screen.findByText(
        /Del 1 nov 2026 al 2 dic 2026 · 2 archivos · 300\sMB/
      )
    ).toBeVisible();
    expect(request).toHaveBeenLastCalledWith(
      '/api/export/media',
      expect.objectContaining({ method: 'POST' })
    );
    expect(screen.queryByRole('checkbox')).toBeNull();

    vi.useFakeTimers({ shouldAdvanceTime: true });
    request.mockResolvedValueOnce(new Response(null, { status: 204 }));
    fireEvent.click(button('Descargar ZIP'));
    await waitFor(() => expect(links).toHaveLength(1));
    expect(request).toHaveBeenLastCalledWith(
      `/api/export/media/${PART.id}`,
      expect.objectContaining({ method: 'HEAD' })
    );
    expect(links[0]).toBe(`/api/export/media/${PART.id} true`);

    answer({ open: { ...PART, delivered: true } });
    await pass(POLL);
    const box = await screen.findByRole('checkbox', {
      name: 'Comprobé que el ZIP se abre y lo guardé en un lugar seguro',
    });
    expect(button('Confirmar y seguir')).toBeDisabled();
    const asked = request.mock.calls.length;
    await pass(POLL * 3);
    expect(request).toHaveBeenCalledTimes(asked);

    fireEvent.click(box);
    request.mockResolvedValueOnce(Response.json({ files: 2 }));
    const next = { ...PART, id: PART.id.replace(/1$/, '2'), delivered: true };
    answer({ open: next });
    fireEvent.click(button('Confirmar y seguir'));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(asked + 2));
    expect(request.mock.calls[asked][0]).toBe(
      `/api/export/media/${PART.id}/confirm`
    );
    // La casilla vuelve a empezar en la parte siguiente.
    await waitFor(() => expect(screen.getByRole('checkbox')).not.toBeChecked());
    expect(button('Confirmar y seguir')).toBeDisabled();
  });

  it('sin nada pendiente lo dice', async () => {
    answer({ exportable: { files: 0, bytes: 0 } });
    renderEs(<CustomerFilesCard />);
    expect(
      await screen.findByText('Ya descargaste todos los archivos.')
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Preparar descarga' })
    ).toBeNull();
  });

  it('si hay que volver a entrar, lo dice y no descarga', async () => {
    answer({ open: PART });
    renderEs(<CustomerFilesCard />);
    request.mockResolvedValueOnce(
      new Response(null, {
        status: 403,
        headers: { 'X-Error-Code': 'reauth_required' },
      })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Descargar ZIP' })
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Vuelve a iniciar sesión para continuar.'
      )
    );
    expect(links).toEqual([]);
  });

  it('consulta solo con la pestaña visible, 30 minutos como máximo', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    answer({ open: PART });
    const view = renderEs(<CustomerFilesCard />);
    const download = await screen.findByRole('button', {
      name: 'Descargar ZIP',
    });
    request.mockImplementation(async (_url, init) =>
      init?.method === 'HEAD'
        ? new Response(null, { status: 204 })
        : Response.json({ ...STATE, open: PART })
    );
    fireEvent.click(download);
    await waitFor(() => expect(links).toHaveLength(1));

    request.mockClear();
    await pass(POLL);
    expect(request).toHaveBeenCalledTimes(1);

    visibility('hidden');
    await pass(POLL * 4);
    expect(request).toHaveBeenCalledTimes(1);
    visibility('visible');
    await pass(0);
    expect(request).toHaveBeenCalledTimes(2);

    await pass(31 * 60_000);
    request.mockClear();
    await pass(POLL * 4);
    expect(request).not.toHaveBeenCalled();

    fireEvent.click(download);
    await waitFor(() => expect(links).toHaveLength(2));
    view.unmount();
    request.mockClear();
    await pass(POLL * 4);
    visibility('visible');
    expect(request).not.toHaveBeenCalled();
  });
});

describe('cuando se llena el espacio', () => {
  const radio = (name: string) => screen.getByRole('radio', { name });
  const sent = () => request.mock.calls.at(-1)!;

  it('marca lo elegido y guarda el cambio', async () => {
    answer({});
    renderEs(<CustomerFilesCard />);
    expect(
      await screen.findByRole('group', { name: 'Cuando se llene el espacio' })
    ).toBeVisible();
    expect(radio('Borrar los que ya descargaste')).toBeChecked();

    answer({ whenFull: 'stop' });
    fireEvent.click(radio('No borrar nada'));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Cambios guardados')
    );
    expect(sent()[1]).toMatchObject({
      method: 'PUT',
      body: '{"whenFull":"stop"}',
    });
    expect(radio('No borrar nada')).toBeChecked();
  });

  it('borrar siempre los más antiguos pide confirmación', async () => {
    answer({});
    renderEs(<CustomerFilesCard />);
    await screen.findByRole('group');

    fireEvent.click(radio('Borrar siempre los más antiguos'));
    expect(
      await screen.findByRole('dialog', {
        name: '¿Borrar archivos sin descargar?',
      })
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(request).toHaveBeenCalledTimes(1);
    expect(radio('Borrar los que ya descargaste')).toBeChecked();

    fireEvent.click(radio('Borrar siempre los más antiguos'));
    answer({ whenFull: 'release_oldest' });
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Borrar siempre los más antiguos',
      })
    );
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(sent()[1]).toMatchObject({
      body: '{"whenFull":"release_oldest"}',
    });
  });

  it('sin nada confirmado no ofrece borrar de la nube', async () => {
    answer({});
    renderEs(<CustomerFilesCard />);
    await screen.findByRole('group');
    expect(
      screen.queryByRole('button', { name: 'Borrar de la nube' })
    ).toBeNull();
  });

  const openRelease = async () => {
    answer({ exported: { files: 3, bytes: 200_000_000 } });
    renderEs(<CustomerFilesCard />);
    expect(
      await screen.findByText(/200\sMB descargados y todavía en la nube/)
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Borrar de la nube' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Borrar de la nube',
    });
    expect(dialog).toHaveTextContent('Dejarán de verse en los chats.');
    expect(request).toHaveBeenCalledTimes(1);
    return dialog;
  };
  const confirm = (dialog: HTMLElement) =>
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Borrar de la nube' })
    );

  it('borra de la nube tras confirmar', async () => {
    const dialog = await openRelease();
    answer({});
    confirm(dialog);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'Se están borrando los archivos'
      )
    );
    expect(sent()[0]).toBe('/api/account/inbound-media/release');
    expect(sent()[1]).toMatchObject({ method: 'POST' });
    expect(
      screen.queryByRole('button', { name: 'Borrar de la nube' })
    ).toBeNull();
  });

  it('si hay que volver a entrar, lo dice', async () => {
    const dialog = await openRelease();
    request.mockResolvedValueOnce(
      Response.json({ code: 'reauth_required' }, { status: 403 })
    );
    // Lo que se vuelve a leer después.
    answer({ exported: { files: 3, bytes: 200_000_000 } });
    confirm(dialog);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Vuelve a iniciar sesión para continuar.'
      )
    );
    expect(toast.success).not.toHaveBeenCalled();
  });
});
