import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuickRepliesManager } from './quick-replies-manager';

const { permissions, toast } = vi.hoisted(() => ({
  permissions: { canManage: true },
  toast: { error: vi.fn(), success: vi.fn() },
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/use-can', () => ({ useCan: () => permissions.canManage }));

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
