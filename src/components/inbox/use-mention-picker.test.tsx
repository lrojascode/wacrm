import { useEffect, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../../../messages/es.json';
import { resetMentionMembers } from '@/lib/notes/mention-members';
import { useMentionPicker } from './use-mention-picker';

const MEMBERS = [
  {
    user_id: 'ana-id',
    full_name: 'Ana Pérez',
    avatar_url: null,
    mentionable: true,
  },
  {
    user_id: 'lucas-id',
    full_name: 'Lucas Anaya',
    avatar_url: null,
    mentionable: true,
  },
  {
    user_id: 'anabel-id',
    full_name: 'Anabel Ruiz',
    avatar_url: null,
    mentionable: false,
  },
];

let api: ReturnType<typeof useMentionPicker>;
let lastHandled = false;

function Harness({
  enabled = true,
  scope = 'u:a',
}: {
  enabled?: boolean;
  scope?: string | null;
}) {
  const [value, setValue] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const picker = useMentionPicker({
    value,
    onChange: setValue,
    textareaRef: ref,
    scope,
    enabled,
  });
  useEffect(() => {
    api = picker;
  });
  return (
    <div className="relative">
      {picker.menu}
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          picker.syncCaret(e.target);
        }}
        onKeyDown={(e) => {
          lastHandled = picker.onKeyDown(e);
        }}
        {...picker.textareaProps}
      />
    </div>
  );
}

const mount = (props?: { enabled?: boolean; scope?: string | null }) =>
  render(
    <NextIntlClientProvider locale="es" messages={messages}>
      <Harness {...props} />
    </NextIntlClientProvider>
  );

const type = (text: string) => {
  const box = screen.getByRole('textbox') as HTMLTextAreaElement;
  box.focus();
  box.setSelectionRange(text.length, text.length);
  fireEvent.change(box, { target: { value: text } });
  box.setSelectionRange(text.length, text.length);
  fireEvent.change(box, { target: { value: text } });
  return box;
};
const press = (key: string, init: Record<string, unknown> = {}) =>
  fireEvent.keyDown(screen.getByRole('textbox'), { key, ...init });
const settle = () => act(async () => {});

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetMentionMembers();
  fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ members: MEMBERS }),
  });
  vi.stubGlobal('fetch', fetchMock);
  lastHandled = false;
});
afterEach(() => vi.unstubAllGlobals());

describe('useMentionPicker', () => {
  it('al escribir @ se abre y carga', async () => {
    mount();
    type('@');
    expect(screen.getByText('Cargando compañeros…')).toBeTruthy();
    await settle();
    expect(screen.getByText('Ana Pérez')).toBeTruthy();
    expect(screen.getByText('Lucas Anaya')).toBeTruthy();
    expect(
      screen.getByText('No pueden ver este chat: Anabel Ruiz')
    ).toBeTruthy();
  });

  it('filtra al escribir', async () => {
    mount();
    type('@lu');
    await settle();
    expect(screen.getByText('Lucas Anaya')).toBeTruthy();
    expect(screen.queryByText('Ana Pérez')).toBeNull();
  });

  it('Enter menciona a la opción activa', async () => {
    mount();
    type('@');
    await settle();
    press('ArrowDown');
    press('Enter');
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(
      '@Lucas Anaya '
    );
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('Tab también', async () => {
    mount();
    type('@');
    await settle();
    press('Tab');
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(
      '@Ana Pérez '
    );
  });

  it('las flechas dan la vuelta', async () => {
    mount();
    type('@');
    await settle();
    press('ArrowUp');
    const options = screen.getAllByRole('option');
    expect(options[1].getAttribute('aria-selected')).toBe('true');
  });

  it('Escape cierra y no reabre en esa palabra', async () => {
    mount();
    type('@a');
    await settle();
    expect(screen.getByRole('listbox')).toBeTruthy();
    press('Escape');
    expect(screen.queryByRole('listbox')).toBeNull();
    type('@an');
    expect(screen.queryByRole('listbox')).toBeNull();
    type('@an @');
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  it('un clic menciona', async () => {
    mount();
    type('@');
    await settle();
    fireEvent.click(screen.getByText('Ana Pérez'));
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(
      '@Ana Pérez '
    );
  });

  it('quien no puede ver el chat no es una opción', async () => {
    mount();
    type('@anab');
    await settle();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(
      screen.getByText('No hay compañeros que puedas mencionar.')
    ).toBeTruthy();
    expect(
      screen.getByText('No pueden ver este chat: Anabel Ruiz')
    ).toBeTruthy();
    press('Enter');
    expect(lastHandled).toBe(false);
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(
      '@anab'
    );
  });

  it('sin coincidencias se cierra', async () => {
    mount();
    type('@zzz');
    await settle();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(
      screen.queryByText('No hay compañeros que puedas mencionar.')
    ).toBeNull();
  });

  it('serialize convierte lo elegido', async () => {
    mount();
    type('@');
    await settle();
    fireEvent.click(screen.getByText('Ana Pérez'));
    expect(api.serialize('@Ana Pérez mira')).toContain(
      '@[Ana Pérez](user:ana-id)'
    );
    act(() => api.reset());
    expect(api.serialize('@Ana Pérez mira')).toBe('@Ana Pérez mira');
  });

  it('un nombre editado deja de ser mención', async () => {
    mount();
    type('@');
    await settle();
    fireEvent.click(screen.getByText('Ana Pérez'));
    expect(api.serialize('@Ana Pére mira')).not.toContain('user:');
  });

  it('mientras un IME compone, nada', async () => {
    mount();
    type('@');
    await settle();
    fireEvent.keyDown(screen.getByRole('textbox'), {
      key: 'Enter',
      isComposing: true,
    });
    expect(lastHandled).toBe(true);
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(
      '@'
    );
  });

  it.each([{ enabled: false }, { scope: null }])(
    'apagado, no hay menú (%j)',
    async (props) => {
      mount(props);
      type('@');
      await settle();
      expect(screen.queryByRole('listbox')).toBeNull();
      expect(screen.queryByText('Cargando compañeros…')).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );

  it('un fallo al cargar no bloquea', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({}),
    });
    mount();
    type('@');
    await settle();
    expect(screen.getByText('No se pudo cargar el equipo.')).toBeTruthy();
    press('Enter');
    expect(lastHandled).toBe(false);
  });

  it('la caja anuncia la lista', async () => {
    mount();
    type('@');
    await settle();
    const box = screen.getByRole('textbox');
    expect(box.getAttribute('aria-controls')).toBeTruthy();
    expect(box.getAttribute('aria-activedescendant')).toBe(
      screen.getAllByRole('option')[0].id
    );
  });
});
