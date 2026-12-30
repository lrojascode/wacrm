import type { SupabaseClient } from '@supabase/supabase-js';
import {
  act,
  cleanup,
  fireEvent,
  waitFor,
  render,
  screen,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../messages/es.json';
import { InboxStore } from '@/lib/inbox/store';
import type { ChatStateRow, ChatStates } from '@/lib/inbox/user-state';
import type { Contact, Conversation, Tag } from '@/types';

const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));
const pipelinePermission = vi.hoisted(() => ({ on: true }));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({
    user: { id: 'me' },
    account: { name: 'Acme' },
    accountId: 'acct',
    accountRole: 'agent',
    profileLoading: false,
    workspacePermissions: new Set([
      'conversations.read',
      'conversations.write',
      ...(pipelinePermission.on ? ['pipeline.read'] : []),
    ]),
  }),
}));
vi.mock('@/components/contacts/contact-form', () => ({
  ContactForm: () => null,
}));
const { ConversationList } = await import('./conversation-list');

const chat = (id: string, extra: Partial<Conversation> = {}) =>
  ({
    id,
    contact_id: `k-${id}`,
    status: 'open',
    unread_count: 0,
    last_message_text: 'hola',
    last_message_at: '2026-12-16T12:00:00Z',
    contact: { id: `k-${id}`, name: id, phone: '1' },
    ...extra,
  }) as Conversation;
const chats = [
  chat('Propio', { assigned_agent_id: 'me', last_inbox_sender: 'customer' }),
  chat('De Ana', { assigned_agent_id: 'ana', last_inbox_sender: 'agent' }),
  chat('Libre', { last_inbox_sender: 'customer' }),
  chat('En espera', { status: 'pending', last_inbox_sender: 'agent' }),
];
// jsdom has no animations, and the scroll area waits for them.
Element.prototype.getAnimations ??= () => [];
let store: InboxStore;
const onSelect = vi.fn();
const rows = () =>
  [
    ...screen
      .getByTestId('conversation-list')
      .querySelectorAll('button[data-conversation-id]'),
  ].map((row) => row.getAttribute('data-conversation-id'));

beforeEach(() => {
  sessionStorage.clear();
  pipelinePermission.on = true;
  store = new InboxStore('acct', {} as SupabaseClient);
  store.set({
    dealStates: new Map([['k-Propio', { state: 'won', stage: 'Ganado' }]]),
    conversations: chats,
    loaded: true,
    complete: true,
    hasAi: false,
    agents: new Map([
      ['ana', 'Ana Ruiz'],
      ['me', 'Yo Mismo'],
    ]),
  });
  render(
    <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">
      <ConversationList
        store={store}
        conversations={chats}
        activeConversationId="Libre"
        onSelect={onSelect}
      />
    </NextIntlClientProvider>
  );
});

describe('queues on a computer (PROD-003)', () => {
  const queue = () =>
    screen.getByRole('button', { name: /^Colas de atención:/ });

  it.each([
    ['Mías', '1', ['Propio']],
    ['Sin asignar', '2', ['Libre', 'En espera']],
    ['Equipo', '1', ['De Ana']],
  ])('%s is two clicks away, with its count', async (name, count, expected) => {
    expect(queue().closest('.lg\\:hidden')).toBeNull();
    fireEvent.click(queue());
    const option = await screen.findByRole('menuitemradio', {
      name: new RegExp(`^${name}`),
    });
    expect(option).toHaveTextContent(count);
    fireEvent.click(option);
    expect(rows()).toEqual(expected);
    // The control always says what is being hidden.
    expect(queue()).toHaveTextContent(name);
  });

  it('unanswered and the order are there too', () => {
    const unreplied = screen.getByRole('switch', { name: 'Sin responder' });
    expect(unreplied.closest('.lg\\:hidden')).toBeNull();
    fireEvent.click(unreplied);
    expect(rows()).toEqual(['Propio', 'Libre']);
    fireEvent.click(screen.getByRole('button', { name: 'Más recientes' }));
    expect(rows()).toEqual(['Libre', 'Propio']);
  });

  it('each row says who has it', () => {
    const row = document.querySelector<HTMLElement>(
      'button[data-conversation-id="De Ana"]'
    )!;
    expect(
      within(row).getAllByRole('img', { name: 'Asignada a Ana Ruiz' }).length
    ).toBeGreaterThan(0);
  });
});

it('a filter chosen on a wide screen is still in sight on a phone', () => {
  expect(
    screen.queryByRole('button', { name: 'Pendientes', pressed: true })
  ).toBeNull();
  store.setView({ filter: 'pending' });
  return screen.findByRole('button', { name: 'Pendientes', pressed: true });
});

it('the search field is 16 px with a touch keyboard (MOB-005)', () => {
  const { classList } = screen.getByRole('textbox');
  expect(classList).toContain('text-base');
  expect(
    [...classList].filter(
      (name) => /(^|:)text-sm$/.test(name) && !name.startsWith('file:')
    )
  ).toEqual(['lg:pointer-fine:text-sm']);
});

it('the state and the open chat do not depend on colour (A11Y-006)', () => {
  const open = document.querySelector<HTMLElement>(
    'button[data-conversation-id="Libre"]'
  )!;
  expect(open).toHaveAttribute('aria-current', 'true');
  expect(
    within(open).getByRole('img', { name: 'Abierta' })
  ).toBeInTheDocument();
  const pending = document.querySelector<HTMLElement>(
    'button[data-conversation-id="En espera"]'
  )!;
  expect(within(pending).getByText('Pendiente')).toBeVisible();
});

it('tells apart opening with the keyboard, to take the focus along', () => {
  const row = document.querySelector<HTMLElement>(
    'button[data-conversation-id="Propio"]'
  )!;
  fireEvent.click(row, { detail: 1 });
  fireEvent.click(row, { detail: 0 });
  expect(onSelect.mock.calls.map(([, byKeyboard]) => byKeyboard)).toEqual([
    false,
    true,
  ]);
});

describe('when not every chat fits here (SCALE-002)', () => {
  it('the queues and the companies are those of the whole account', async () => {
    act(() =>
      store.set({
        queueCounts: {
          all: 10_000,
          mine: 40,
          unassigned: 9000,
          ai: 7,
          team: 960,
        },
        companies: ['Acme', 'Zeta'],
      })
    );
    const queue = screen.getByRole('button', {
      name: 'Colas de atención: Todas 10000',
    });
    fireEvent.click(queue);
    expect(
      await screen.findByRole('menuitemradio', { name: /^Equipo/ })
    ).toHaveTextContent('960');
    // Without an assistant that answers there is no queue of its own.
    expect(
      screen.getByRole('menuitemradio', { name: /^Agentes IA/ })
    ).toHaveTextContent('0');
    fireEvent.click(
      screen.getByRole('button', { name: 'Empresa', hidden: true })
    );
    expect(
      await screen.findByRole('menuitem', { name: 'Zeta' })
    ).toBeInTheDocument();
  });

  it('a search that could not reach the server says so, and can be tried again', () => {
    const loadMore = vi.spyOn(store, 'loadMore').mockImplementation(() => {});
    act(() => {
      store.setView({ search: 'nadie' });
      store.set({ moreFailed: true });
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'No se pudieron cargar las conversaciones'
    );
    expect(screen.queryByText('No se encontraron conversaciones')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(loadMore).toHaveBeenCalledOnce();
  });
});

describe('estado del negocio en la lista', () => {
  const row = (name: string) =>
    document.querySelector<HTMLElement>(
      `button[data-conversation-id="${name}"]`
    )!;

  it('un chat con negocio muestra su punto', () => {
    expect(
      within(row('Propio')).getAllByRole('img', { name: 'Negocio: Ganado' })
        .length
    ).toBeGreaterThan(0);
  });

  it('un chat sin negocio no tiene punto de negocio, y el de estado sigue', () => {
    expect(
      within(row('Libre')).queryByRole('img', { name: /^Negocio/ })
    ).toBeNull();
    expect(
      within(row('Libre')).getByRole('img', { name: 'Abierta' })
    ).toBeInTheDocument();
  });

  it('sin permiso de embudos no hay punto', () => {
    cleanup();
    pipelinePermission.on = false;
    render(
      <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">
        <ConversationList
          store={store}
          conversations={chats}
          activeConversationId="Libre"
          onSelect={onSelect}
        />
      </NextIntlClientProvider>
    );
    expect(
      within(row('Propio')).queryByRole('img', { name: /^Negocio/ })
    ).toBeNull();
  });
});

describe('chats fijados y marcados como no leídos', () => {
  const state = (
    id: string,
    row: { pinned_at?: string; marked_unread_at?: string; archived_at?: string }
  ): [string, ChatStateRow] => [
    id,
    {
      conversation_id: id,
      pinned_at: row.pinned_at ?? null,
      marked_unread_at: row.marked_unread_at ?? null,
      archived_at: row.archived_at ?? null,
      updated_at: '2026-12-16T12:00:00Z',
    },
  ];
  const setStates = (entries: [string, ChatStateRow][]) =>
    act(() =>
      store.set({
        chatStates: new Map(entries) as ChatStates,
        chatStatesLoaded: true,
      })
    );
  const rowOf = (id: string) =>
    document.querySelector<HTMLElement>(
      `button[data-conversation-id="${id}"]`
    )!;
  const phone = (matches: boolean) =>
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches,
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList
    );
  const mount = (
    extra: { onRequestDelete?: () => void; conversations?: Conversation[] } = {}
  ) => {
    cleanup();
    render(
      <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">
        <ConversationList
          store={store}
          conversations={chats}
          activeConversationId="Libre"
          onSelect={onSelect}
          {...extra}
        />
      </NextIntlClientProvider>
    );
  };
  const openMenu = async (name: string) => {
    fireEvent.click(
      screen.getByRole('button', { name: `Más acciones de ${name}` })
    );
  };
  let write: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    write = vi.spyOn(store, 'setChatState').mockResolvedValue('ok');
    toasts.error.mockClear();
    toasts.success.mockClear();
    onSelect.mockClear();
  });

  it('los fijados van arriba, el último fijado primero', () => {
    setStates([
      state('En espera', { pinned_at: '2026-12-16T10:00:00Z' }),
      state('De Ana', { pinned_at: '2026-12-16T11:00:00Z' }),
    ]);
    expect(rows().slice(0, 2)).toEqual(['De Ana', 'En espera']);
    expect(screen.getByText('Fijados')).toBeInTheDocument();
    expect(screen.getByRole('separator')).toBeInTheDocument();
  });

  it('sin fijados no hay grupo', () => {
    expect(screen.queryByText('Fijados')).toBeNull();
    expect(screen.queryByRole('separator')).toBeNull();
    expect(rows()).toEqual(['Propio', 'De Ana', 'Libre', 'En espera']);
  });

  it('un fijado que no cumple el filtro no aparece', () => {
    setStates([state('En espera', { pinned_at: '2026-12-16T10:00:00Z' })]);
    act(() => store.setView({ filter: 'open' }));
    expect(rows()).not.toContain('En espera');
    expect(screen.queryByText('Fijados')).toBeNull();
  });

  it('al buscar no hay grupo', () => {
    setStates([state('En espera', { pinned_at: '2026-12-16T10:00:00Z' })]);
    act(() => store.setView({ search: 'a' }));
    expect(screen.queryByText('Fijados')).toBeNull();
    expect(
      within(rowOf('En espera')).getByRole('img', { name: 'Chat fijado' })
    ).toBeInTheDocument();
  });

  it('el menú de la fila fija y desfija', async () => {
    await openMenu('Libre');
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Fijar chat' })
    );
    expect(write).toHaveBeenCalledWith('Libre', { pinned: true });
    write.mockClear();
    setStates([state('Libre', { pinned_at: '2026-12-16T10:00:00Z' })]);
    await openMenu('Libre');
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Desfijar chat' })
    );
    expect(write).toHaveBeenCalledWith('Libre', { pinned: false });
  });

  it('archivar saca el chat de la lista, avisa y se puede deshacer', async () => {
    await openMenu('Libre');
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Archivar chat' })
    );
    expect(write).toHaveBeenCalledWith('Libre', { archived: true });
    await waitFor(() =>
      expect(toasts.success).toHaveBeenCalledWith(
        'Chat archivado',
        expect.objectContaining({
          action: expect.objectContaining({ label: 'Deshacer' }),
        })
      )
    );
    const [, options] = toasts.success.mock.calls.at(-1)!;
    write.mockClear();
    (options as { action: { onClick: () => void } }).action.onClick();
    expect(write).toHaveBeenCalledWith('Libre', { archived: false });
  });

  it('deshacer el archivo de un chat fijado lo vuelve a fijar', async () => {
    setStates([state('Libre', { pinned_at: '2026-12-16T12:00:00Z' })]);
    await openMenu('Libre');
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Archivar chat' })
    );
    await waitFor(() => expect(toasts.success).toHaveBeenCalled());
    const [, options] = toasts.success.mock.calls.at(-1)!;
    write.mockClear();
    (options as { action: { onClick: () => void } }).action.onClick();
    expect(write).toHaveBeenCalledWith('Libre', { pinned: true });
  });

  it('un archivado solo está en «Archivados», y desde ahí se desarchiva', async () => {
    setStates([state('Libre', { archived_at: '2099-01-01T00:00:00Z' })]);
    expect(rows()).not.toContain('Libre');
    act(() => store.setView({ filter: 'archived' }));
    expect(rows()).toEqual(['Libre']);
    await openMenu('Libre');
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Desarchivar chat' })
    );
    expect(write).toHaveBeenCalledWith('Libre', { archived: false });
  });

  it('al buscar también salen los archivados, con su señal', () => {
    setStates([state('Libre', { archived_at: '2099-01-01T00:00:00Z' })]);
    act(() => store.setView({ search: 'Libre' }));
    expect(rows()).toContain('Libre');
    expect(
      within(rowOf('Libre')).getByRole('img', { name: 'Chat archivado' })
    ).toBeInTheDocument();
  });

  it('el menú existe para quien no puede borrar', async () => {
    await openMenu('Propio');
    await screen.findByRole('menuitem', { name: 'Fijar chat' });
    expect(
      screen.queryByRole('menuitem', { name: 'Borrar conversación' })
    ).toBeNull();
    mount({ onRequestDelete: vi.fn() });
    await openMenu('Propio');
    expect(
      await screen.findByRole('menuitem', { name: 'Borrar conversación' })
    ).toBeInTheDocument();
  });

  it('marcar como no leído pinta el punto y entra en «Sin leer»', () => {
    setStates([state('Propio', { marked_unread_at: '2026-12-16T10:00:00Z' })]);
    expect(rowOf('Propio').querySelector('[data-unread-mark]')).not.toBeNull();
    act(() => store.setView({ filter: 'unread' }));
    expect(rows()).toEqual(['Propio']);
  });

  it('con mensajes reales se ve el número, no el punto', () => {
    mount({ conversations: [chat('Libre', { unread_count: 3 })] });
    setStates([state('Libre', { marked_unread_at: '2026-12-16T10:00:00Z' })]);
    expect(
      rowOf('Libre').querySelector('[data-unread-count="3"]')
    ).not.toBeNull();
    expect(rowOf('Libre').querySelector('[data-unread-mark]')).toBeNull();
  });

  it('marcar el chat abierto lo cierra antes', async () => {
    const replace = vi.spyOn(window.history, 'replaceState');
    await openMenu('Libre');
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Marcar como no leído' })
    );
    expect(replace).toHaveBeenCalledWith(null, '', '/inbox');
    expect(write).toHaveBeenCalledWith('Libre', { markedUnread: true });
    expect(replace.mock.invocationCallOrder[0]).toBeLessThan(
      write.mock.invocationCallOrder[0]
    );
    replace.mockClear();
    await openMenu('Propio');
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Marcar como no leído' })
    );
    expect(replace).not.toHaveBeenCalled();
    replace.mockRestore();
  });

  it('el límite avisa', async () => {
    write.mockResolvedValue('pin_limit');
    await openMenu('Propio');
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Fijar chat' })
    );
    await vi.waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith(
        'Solo puedes fijar 5 chats. Desfija uno para fijar otro.'
      )
    );
    write.mockResolvedValue('failed');
    await openMenu('Propio');
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Fijar chat' })
    );
    await vi.waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith(
        'No se pudo guardar el cambio. Inténtalo de nuevo.'
      )
    );
  });

  const hold = (target: HTMLElement) => {
    fireEvent.pointerDown(target, {
      pointerType: 'touch',
      isPrimary: true,
      clientX: 5,
      clientY: 5,
    });
    act(() => void vi.advanceTimersByTime(500));
  };

  it('en el teléfono, mantener pulsada la fila abre las acciones', async () => {
    const media = phone(true);
    vi.useFakeTimers();
    try {
      mount();
      hold(rowOf('Propio'));
      vi.useRealTimers();
      expect(
        await screen.findByRole('menuitem', { name: 'Fijar chat' })
      ).toBeInTheDocument();
      expect(
        screen.getByRole('menuitem', { name: 'Marcar como no leído' })
      ).toBeInTheDocument();
      fireEvent.click(rowOf('Propio'));
      expect(onSelect).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      media.mockRestore();
    }
  });

  it('en el ordenador, mantener pulsado no hace nada', () => {
    const media = phone(false);
    vi.useFakeTimers();
    try {
      mount();
      hold(rowOf('Propio'));
      expect(screen.queryByRole('menuitem', { name: 'Fijar chat' })).toBeNull();
      fireEvent.click(rowOf('Propio'));
      expect(onSelect).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      media.mockRestore();
    }
  });
});

describe('etiquetas del cliente', () => {
  const tag = (id: string, name = id) =>
    ({ id, name, color: '#3b82f6' }) as Tag;
  const tagged = (id: string, ...tags: Tag[]) =>
    chat(id, {
      contact: { id: `k-${id}`, name: id, phone: '1', tags } as Contact,
    });
  const show = (conversations: Conversation[], tags: Tag[]) => {
    cleanup();
    act(() => store.set({ conversations, tags }));
    const list = (rows: Conversation[]) => (
      <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">
        <ConversationList
          store={store}
          conversations={rows}
          activeConversationId={null}
          onSelect={onSelect}
        />
      </NextIntlClientProvider>
    );
    const view = render(list(conversations));
    return (rows: Conversation[]) => view.rerender(list(rows));
  };
  const rowOf = (id: string) =>
    document.querySelector<HTMLElement>(
      `button[data-conversation-id="${id}"]`
    )!;
  const chips = (id: string) =>
    [...rowOf(id).querySelectorAll('[data-tag]')].map((el) => el.textContent);
  const buttons = () =>
    within(screen.getByRole('group', { name: 'Filtrar por etiqueta' }))
      .getAllByRole('button')
      .map((el) => el.textContent);

  it('cada chat enseña dos, por nombre, y cuántas quedan', () => {
    const [a, b, c, d] = ['Ana', 'Beta', 'Ceta', 'Delta'].map((n) => tag(n));
    show([tagged('Uno', c, a, d, b), tagged('Dos', b), tagged('Tres')], []);
    expect(chips('Uno')).toEqual(['Ana', 'Beta']);
    expect(
      within(rowOf('Uno')).getByRole('img', {
        name: '2 etiquetas más: Ceta, Delta',
      })
    ).toHaveTextContent('+2');
    expect(chips('Dos')).toEqual(['Beta']);
    expect(chips('Tres')).toEqual([]);
  });

  it('se ven también en un ordenador, y junto a la etapa', () => {
    act(() => store.set({ stages: new Map([['k-Uno', 'Cotizado']]) }));
    show([tagged('Uno', tag('Norte'))], []);
    const chip = within(rowOf('Uno')).getByText('Norte');
    expect(chip.closest('.lg\\:hidden')).toBeNull();
    expect(within(rowOf('Uno')).getByText('Cotizado')).toBeInTheDocument();
  });

  it('un botón por etiqueta, las más usadas primero, que filtra y deja de filtrar', () => {
    const [norte, sur, nadie] = [
      tag('n', 'Norte'),
      tag('s', 'Sur'),
      tag('x', 'Nadie'),
    ];
    const all = [tagged('Uno', sur), tagged('Dos', sur, norte), tagged('Tres')];
    const rerender = show(all, [nadie, norte, sur]);
    expect(buttons()).toEqual(['Todos', 'Sur', 'Norte', 'Nadie']);

    fireEvent.click(screen.getByRole('button', { name: 'Norte' }));
    expect(rows()).toEqual(['Dos']);
    // Filtrar trae más chats de esa etiqueta: los botones no se mueven.
    rerender([...all, tagged('Cuatro', norte), tagged('Cinco', norte)]);
    expect(buttons()).toEqual(['Todos', 'Sur', 'Norte', 'Nadie']);

    fireEvent.click(
      screen.getByRole('button', { name: 'Norte', pressed: true })
    );
    expect(rows()).toHaveLength(5);
  });

  it('«Todos» quita las etiquetas elegidas y dice que no hay ninguna', () => {
    const norte = tag('n', 'Norte');
    show([tagged('Uno', norte), tagged('Dos')], [norte]);
    const todos = () => screen.getByRole('button', { name: 'Todos' });
    expect(todos()).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Norte' }));
    expect(todos()).toHaveAttribute('aria-pressed', 'false');
    expect(rows()).toEqual(['Uno']);
    fireEvent.click(todos());
    expect(rows()).toEqual(['Uno', 'Dos']);
  });

  it('en un ordenador el resto está en el menú, y la elegida allí pasa a la fila', async () => {
    const tags = Array.from({ length: 6 }, (_, i) => tag(`t${i}`));
    show([tagged('Uno', tags[5]), tagged('Dos')], tags);
    // La más usada va primero; las demás, por nombre: t4 queda la última.
    const last = () => screen.getByRole('button', { name: 't4', hidden: true });
    expect(last()).toHaveClass('lg:hidden');
    fireEvent.click(
      screen.getByRole('button', { name: 'Todas las etiquetas' })
    );
    fireEvent.click(
      await screen.findByRole('menuitemcheckbox', { name: 't4' })
    );
    expect(last()).not.toHaveClass('lg:hidden');
    expect(last()).toHaveAttribute('aria-pressed', 'true');
  });

  it('una elegida que ya no existe se puede quitar', () => {
    const norte = tag('n', 'Norte');
    act(() => store.setView({ selectedTagIds: ['borrada'] }));
    show([tagged('Uno', norte)], [norte]);
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar todo' }));
    expect(rows()).toEqual(['Uno']);
  });

  it('sin etiquetas no hay fila de botones', () => {
    show([tagged('Uno')], []);
    expect(
      screen.queryByRole('group', { name: 'Filtrar por etiqueta' })
    ).toBeNull();
  });
});
