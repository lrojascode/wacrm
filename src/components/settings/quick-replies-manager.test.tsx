import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuickRepliesManager } from './quick-replies-manager';

const { permissions, toast, media } = vi.hoisted(() => ({
  permissions: { canManage: true },
  toast: { error: vi.fn(), success: vi.fn() },
  media: {
    uploads: 0,
    uploadAccountMedia: vi.fn(),
    deleteAccountMedia: vi.fn(async () => {}),
  },
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/use-can', () => ({ useCan: () => permissions.canManage }));
vi.mock('@/lib/storage/upload-media', () => ({
  uploadAccountMedia: media.uploadAccountMedia,
  deleteAccountMedia: media.deleteAccountMedia,
  libraryMediaUrl: (_bucket: string, path: string) =>
    `https://files.test/${path}`,
}));
vi.mock('@/lib/media/shrink-image', () => ({
  shrinkImage: async (file: File) => file,
}));

const quickReplies = [
  {
    id: '1',
    shortcut: 'saludo',
    title: 'Saludo inicial',
    kind: 'text',
    content_text: 'Hola',
  },
  {
    id: '2',
    title: 'Respuesta antigua',
    kind: 'text',
    content_text: 'Gracias',
  },
];

beforeEach(() => {
  permissions.canManage = true;
  vi.clearAllMocks();
  media.uploads = 0;
  media.uploadAccountMedia.mockImplementation(async () => ({
    path: `account-a/${++media.uploads}-archivo.pdf`,
    publicUrl: 'https://files.test/x',
  }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url, init?: RequestInit) =>
      init?.method === 'POST'
        ? Response.json({ code: 'shortcut_taken' }, { status: 409 })
        : Response.json({ quick_replies: quickReplies })
    )
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ajustes de respuestas rápidas', () => {
  it('muestra el atajo y las respuestas anteriores sin atajo', async () => {
    render(<QuickRepliesManager />);
    expect(await screen.findByText('/saludo')).toBeTruthy();
    expect(screen.getByText('noShortcut')).toBeTruthy();
  });

  it('guarda con el nombre derivado y muestra el conflicto junto al campo', async () => {
    render(<QuickRepliesManager />);
    fireEvent.click(screen.getByRole('button', { name: 'new' }));
    const shortcut = screen.getByRole('textbox', {
      name: 'shortcut',
    }) as HTMLInputElement;
    fireEvent.change(shortcut, { target: { value: '/Catálogo Nuevo' } });
    expect(shortcut.value).toBe('catalogo-nuevo');

    fireEvent.change(screen.getByRole('textbox', { name: 'textPlaceholder' }), {
      target: { value: 'Hola' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/quick-replies',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            title: 'catalogo-nuevo',
            shortcut: 'catalogo-nuevo',
            kind: 'text',
            content_text: 'Hola',
          }),
        })
      )
    );
    expect(await screen.findByText('shortcutTaken')).toBeTruthy();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('con permiso de lectura muestra las respuestas sin acciones de edición', async () => {
    permissions.canManage = false;
    render(<QuickRepliesManager />);
    expect(await screen.findByText('Respuesta antigua')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /new|editNamed|deleteNamed/ })
    ).toBeNull();
  });
});

describe('archivo adjunto', () => {
  const saved = {
    id: '3',
    shortcut: 'catalogo',
    title: 'Catálogo',
    kind: 'text',
    content_text: 'Te paso el catálogo',
    attachment_path: 'account-a/viejo.pdf',
    attachment_kind: 'document',
    attachment_filename: 'Catálogo.pdf',
    attachment_mime: 'application/pdf',
    attachment_size: 2048,
  };
  let answer: (url: string, init?: RequestInit) => Response;
  beforeEach(() => {
    answer = () => Response.json({ ok: true }, { status: 200 });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) =>
        init?.method
          ? answer(url, init)
          : Response.json({ quick_replies: [...quickReplies, saved] })
      )
    );
  });
  const pdf = (name = 'Lista de precios.pdf', size = 1000) =>
    new File([new Uint8Array(size)], name, { type: 'application/pdf' });
  const pick = (file: File) =>
    fireEvent.change(screen.getByTestId('quick-reply-file'), {
      target: { files: [file] },
    });
  const openNew = async () => {
    render(<QuickRepliesManager />);
    await screen.findByText('/saludo');
    fireEvent.click(screen.getByRole('button', { name: 'new' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'shortcut' }), {
      target: { value: 'lista' },
    });
  };
  const openSaved = async () => {
    render(<QuickRepliesManager />);
    fireEvent.click(
      (await screen.findAllByRole('button', { name: 'editNamed' }))[2]
    );
  };
  const sent = (method: string) =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => init?.method === method)
      .map(([, init]) => JSON.parse(String(init!.body)));

  it('subir un archivo lo añade a la respuesta', async () => {
    await openNew();
    pick(pdf());
    await screen.findByText('Lista de precios.pdf');
    const [, upload] = media.uploadAccountMedia.mock.calls[0] as [string, File];
    expect(media.uploadAccountMedia.mock.calls[0][0]).toBe('chat-media');
    expect(upload.name).toBe('Lista de precios.pdf');
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() => expect(sent('POST')).toHaveLength(1));
    expect(sent('POST')[0]).toMatchObject({
      kind: 'text',
      content_text: '',
      attachment: {
        path: 'account-a/1-archivo.pdf',
        kind: 'document',
        filename: 'Lista de precios.pdf',
      },
    });
    expect(media.deleteAccountMedia).not.toHaveBeenCalled();
  });

  it('un tipo no permitido no se sube', async () => {
    await openNew();
    pick(new File(['x'], 'datos.zip', { type: 'application/zip' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('attachmentTypeNotAllowed')
    );
    expect(media.uploadAccountMedia).not.toHaveBeenCalled();
  });

  it('demasiado grande no se sube', async () => {
    await openNew();
    pick(pdf('grande.pdf', 17 * 1024 * 1024));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('attachmentTooLarge')
    );
    expect(media.uploadAccountMedia).not.toHaveBeenCalled();
  });

  it('cancelar borra lo subido en este diálogo', async () => {
    await openNew();
    pick(pdf());
    await screen.findByText('Lista de precios.pdf');
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
    await waitFor(() =>
      expect(media.deleteAccountMedia).toHaveBeenCalledWith(
        'chat-media',
        'account-a/1-archivo.pdf'
      )
    );
  });

  it('cancelar no borra un archivo ya guardado', async () => {
    await openSaved();
    expect(
      await within(await screen.findByRole('dialog')).findByText('Catálogo.pdf')
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
    await act(async () => {});
    expect(media.deleteAccountMedia).not.toHaveBeenCalled();
  });

  it('cambiar un archivo guardado no lo borra desde el navegador', async () => {
    await openSaved();
    await within(await screen.findByRole('dialog')).findByText('Catálogo.pdf');
    pick(pdf());
    await screen.findByText('Lista de precios.pdf');
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() => expect(sent('PATCH')).toHaveLength(1));
    expect(sent('PATCH')[0].attachment.path).toBe('account-a/1-archivo.pdf');
    expect(media.deleteAccountMedia).not.toHaveBeenCalled();
  });

  it('subir dos veces antes de guardar borra el primero', async () => {
    await openNew();
    pick(pdf('uno.pdf'));
    await screen.findByText('uno.pdf');
    pick(pdf('dos.pdf'));
    await screen.findByText('dos.pdf');
    expect(media.deleteAccountMedia).toHaveBeenCalledWith(
      'chat-media',
      'account-a/1-archivo.pdf'
    );
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() => expect(sent('POST')).toHaveLength(1));
    expect(media.deleteAccountMedia).toHaveBeenCalledTimes(1);
  });

  it('quitar un archivo recién subido lo borra; quitar uno guardado no', async () => {
    await openSaved();
    await within(await screen.findByRole('dialog')).findByText('Catálogo.pdf');
    fireEvent.click(screen.getByRole('button', { name: 'removeFile' }));
    expect(media.deleteAccountMedia).not.toHaveBeenCalled();
    pick(pdf());
    await screen.findByText('Lista de precios.pdf');
    fireEvent.click(screen.getByRole('button', { name: 'removeFile' }));
    expect(media.deleteAccountMedia).toHaveBeenCalledWith(
      'chat-media',
      'account-a/1-archivo.pdf'
    );
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() => expect(sent('PATCH')).toHaveLength(1));
    expect(sent('PATCH')[0].attachment).toBeNull();
  });

  it('con archivo se puede guardar sin texto; sin ninguno de los dos, no', async () => {
    await openNew();
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    expect(toast.error).toHaveBeenCalledWith('textOrAttachmentRequired');
    expect(sent('POST')).toHaveLength(0);
    pick(pdf());
    await screen.findByText('Lista de precios.pdf');
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() => expect(sent('POST')).toHaveLength(1));
  });

  it('si el servidor dice que el archivo ya no está, se quita del formulario y se avisa', async () => {
    answer = () =>
      Response.json({ code: 'attachment_not_found' }, { status: 400 });
    await openSaved();
    await within(await screen.findByRole('dialog')).findByText('Catálogo.pdf');
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('attachmentMissing')
    );
    expect(
      within(screen.getByRole('dialog')).queryByText('Catálogo.pdf')
    ).toBeNull();
    expect(screen.getByRole('button', { name: 'attachFile' })).toBeTruthy();
  });
});
