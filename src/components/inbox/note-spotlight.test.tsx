import {
  act,
  render,
  screen,
  waitFor,
  fireEvent,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../messages/es.json';

const mocks = vi.hoisted(() => ({
  maybeSingle: vi.fn(),
  me: '3f2a9c10-1b2c-4d3e-8f40-5a6b7c8d9e0f',
}));
const ME = mocks.me;
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: mocks.maybeSingle }) }),
    }),
  }),
}));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ user: { id: mocks.me } }),
}));

const { NoteSpotlight } = await import('./note-spotlight');

const note = (overrides: Record<string, unknown> = {}) => ({
  id: 'n1',
  contact_id: 'c1',
  user_id: 'ana',
  note_text: `Revisar con @[Yo](user:${ME}) el viernes`,
  created_at: '2026-12-16T10:00:00Z',
  ...overrides,
});
const view = (
  props: Partial<React.ComponentProps<typeof NoteSpotlight>> = {}
) =>
  render(
    <NextIntlClientProvider locale="es" messages={messages} timeZone="UTC">
      <NoteSpotlight
        noteId="n1"
        contactId="c1"
        names={new Map([['ana', 'Ana']])}
        onClose={() => {}}
        {...props}
      />
    </NextIntlClientProvider>
  );

beforeEach(() => mocks.maybeSingle.mockReset());

it('mientras lee, lo dice', async () => {
  let finish: (value: unknown) => void = () => {};
  mocks.maybeSingle.mockReturnValue(
    new Promise((resolve) => (finish = resolve))
  );
  view();
  expect(screen.getByText('Cargando nota…')).toBeVisible();
  await act(async () => finish({ data: null, error: null }));
});

it('muestra la nota con la mención propia resaltada', async () => {
  mocks.maybeSingle.mockResolvedValue({ data: note(), error: null });
  const { container } = view();
  expect(await screen.findByText(/Escrita por Ana/)).toBeVisible();
  expect(container.textContent).toContain('Revisar con @Yo el viernes');
  expect(container.querySelector(`[data-mention="${ME}"]`)).toHaveClass(
    'bg-primary/25'
  );
});

it('una nota que no existe', async () => {
  mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
  view();
  expect(
    await screen.findByText('Esta nota ya no está disponible.')
  ).toBeVisible();
});

it('una nota de otro contacto', async () => {
  mocks.maybeSingle.mockResolvedValue({
    data: note({ contact_id: 'otro' }),
    error: null,
  });
  view();
  expect(
    await screen.findByText('Esta nota ya no está disponible.')
  ).toBeVisible();
});

it('se cierra con el botón y con Escape', async () => {
  mocks.maybeSingle.mockResolvedValue({ data: note(), error: null });
  const onClose = vi.fn();
  view({ onClose });
  await screen.findByText(/Escrita por Ana/);
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar nota' }));
  expect(onClose).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(screen.getByTestId('note-spotlight'), { key: 'Escape' });
  expect(onClose).toHaveBeenCalledTimes(2);
});

it('recibe el foco al aparecer', async () => {
  mocks.maybeSingle.mockResolvedValue({ data: note(), error: null });
  view();
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByTestId('note-spotlight'))
  );
});
