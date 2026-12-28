import type { SupabaseClient } from '@supabase/supabase-js';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import es from '../../../messages/es.json';
import { InboxStore } from '@/lib/inbox/store';
import type { Conversation, Tag } from '@/types';

const mocks = vi.hoisted(() => ({
  write: true,
  add: vi.fn(),
  remove: vi.fn(),
  error: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { error: mocks.error } }));
vi.mock('@/hooks/use-workspace-permissions', () => ({
  useWorkspacePermissions: () => ({
    can: (action: string) => action !== 'contacts.write' || mocks.write,
  }),
}));
vi.mock('@/lib/contacts/tag-api', () => ({
  addContactTag: mocks.add,
  deleteContactTag: mocks.remove,
}));
const { ContactTags } = await import('./contact-tags');
const { ChatTagPicker } = await import('./chat-tag-picker');
const { useInboxSlice } = await import('./inbox-data-provider');

Element.prototype.getAnimations ??= () => [];
const tag = (id: string) => ({ id, name: id, color: '#3b82f6' }) as Tag;
const [norte, sur] = [tag('Norte'), tag('Sur')];
const chat = (id: string, contact_id: string) =>
  ({
    id,
    contact_id,
    contact: { id: contact_id, tags: [norte] },
  }) as Conversation;

let store: InboxStore;
const tagsOf = (id: string) =>
  store
    .getState()
    .conversations.find((row) => row.id === id)
    ?.contact?.tags?.map(({ name }) => name);

function Panel() {
  const [tags, setTags] = useState([norte]);
  return (
    <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">
      <ContactTags
        contactId="k1"
        tags={tags}
        onTagsChange={setTags}
        failed={false}
        store={store}
      />
    </NextIntlClientProvider>
  );
}
const open = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Editar etiquetas' }));
const option = (name: string) =>
  screen.findByRole('menuitemcheckbox', { name });

beforeEach(() => {
  mocks.write = true;
  mocks.add.mockReset().mockResolvedValue({ added: true });
  mocks.remove.mockReset().mockResolvedValue({});
  mocks.error.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  store = new InboxStore('acct', {} as SupabaseClient);
  store.set({
    tags: [norte, sur],
    conversations: [chat('c1', 'k1'), chat('c2', 'k1'), chat('c3', 'k2')],
  });
});

it('poner una la guarda y la enseña en los chats de ese cliente', async () => {
  render(<Panel />);
  open();
  expect(await option('Norte')).toBeChecked();
  await act(async () => fireEvent.click(await option('Sur')));
  expect(mocks.add).toHaveBeenCalledWith('k1', 'Sur');
  expect(await option('Sur')).toBeChecked();
  expect(tagsOf('c1')).toEqual(['Norte', 'Sur']);
  expect(tagsOf('c2')).toEqual(['Norte', 'Sur']);
  expect(tagsOf('c3')).toEqual(['Norte']);
});

it('quitarla la quita de los dos sitios', async () => {
  render(<Panel />);
  open();
  await act(async () => fireEvent.click(await option('Norte')));
  expect(mocks.remove).toHaveBeenCalledWith('k1', 'Norte');
  expect(screen.getByText('Sin etiquetas')).toBeInTheDocument();
  expect(tagsOf('c1')).toEqual([]);
  expect(tagsOf('c3')).toEqual(['Norte']);
});

it('si no se guarda, vuelve a como estaba y lo dice', async () => {
  let fail!: (error: Error) => void;
  mocks.add.mockReturnValue(new Promise((_, no) => (fail = no)));
  render(<Panel />);
  open();
  fireEvent.click(await option('Sur'));
  // Se ve al momento, y no se puede repetir mientras se guarda.
  expect(await option('Sur')).toBeChecked();
  fireEvent.click(await option('Sur'));
  expect(mocks.add).toHaveBeenCalledOnce();
  await act(async () => fail(new Error('no')));
  expect(await option('Sur')).not.toBeChecked();
  expect(tagsOf('c1')).toEqual(['Norte']);
  expect(mocks.error).toHaveBeenCalledWith(
    'No se pudo cambiar la etiqueta. Inténtalo de nuevo.'
  );
});

it('sin permiso para editar contactos solo se ven', () => {
  mocks.write = false;
  render(<Panel />);
  expect(screen.getByText('Norte')).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
});

it('una empresa sin etiquetas encuentra dónde crearlas', async () => {
  store.set({ tags: [] });
  render(<Panel />);
  open();
  expect(
    await screen.findByRole('menuitem', {
      name: 'Crear etiquetas en Configuración',
    })
  ).toHaveAttribute('href', '/settings?tab=fields');
});

/** La cabecera del chat: lee las etiquetas del cliente de la bandeja. */
function Header() {
  const contact = useInboxSlice(
    store,
    (state) => state.conversations.find(({ id }) => id === 'c1')!.contact!
  );
  return (
    <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">
      <ChatTagPicker contact={contact} store={store} />
    </NextIntlClientProvider>
  );
}

it('la cabecera del chat dice cuáles tiene y las cambia', async () => {
  render(<Header />);
  const picker = (name: string) => screen.getByRole('button', { name });
  fireEvent.click(picker('Norte'));
  await act(async () => fireEvent.click(await option('Sur')));
  expect(mocks.add).toHaveBeenCalledWith('k1', 'Sur');
  const both = screen.getByLabelText('2 etiquetas: Norte, Sur', {
    selector: 'button',
  });
  expect(both.querySelectorAll('[data-dot]')).toHaveLength(2);

  await act(async () => fireEvent.click(await option('Sur')));
  await act(async () => fireEvent.click(await option('Norte')));
  expect(
    screen.getByLabelText('Etiquetar', { selector: 'button' })
  ).toBeInTheDocument();
  expect(tagsOf('c1')).toEqual([]);
});
