import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import type { Quote } from '@/lib/quotes/types';

const auth = vi.hoisted(() => ({ isViewer: false }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
const perms = vi.hoisted(() => ({ write: true }));
vi.mock('@/hooks/use-workspace-permissions', () => ({
  useWorkspacePermissions: () => ({
    can: (p: string) => p === 'conversations.write' && perms.write,
    loading: false,
  }),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const list = vi.hoisted(() => ({
  quotes: [] as unknown[],
  failed: false,
  reload: vi.fn(),
}));
vi.mock('@/hooks/use-contact-quotes', () => ({
  useContactQuotes: () => ({
    quotes: list.quotes,
    loading: false,
    failed: list.failed,
    reload: list.reload,
  }),
}));
vi.mock('@/hooks/use-quote-settings', () => ({
  useQuoteSettings: () => ({
    settings: {},
    loading: false,
    failed: false,
    reload: vi.fn(),
  }),
}));
const builder = vi.hoisted(() => ({
  props: null as null | Record<string, unknown>,
}));
vi.mock('./quote-builder-dialog', () => ({
  QuoteBuilderDialog: (props: Record<string, unknown>) => {
    builder.props = props;
    return <div data-testid="builder" />;
  },
}));
const { ContactQuotes, quoteActions } = await import('./contact-quotes');

const quote = (extra: Partial<Quote>): Quote =>
  ({
    id: 'q1',
    status: 'sent',
    number: 42,
    currency: 'PEN',
    total: 120,
    valid_until: '2099-01-01T00:00:00Z',
    file_path: 'quotes/q1.png',
    doc_settings: {
      valid_until_local: '2099-01-01T10:30',
      validity_unit: 'days',
    },
    ...extra,
  }) as Quote;

const fetchMock = vi.fn();
function show(quotes: Quote[], conversationId: string | undefined = 'c1') {
  list.quotes = quotes;
  return renderEs(
    <ContactQuotes
      contact={{ id: 'k1', name: 'Ana', phone: '+51999000111' }}
      conversationId={conversationId}
    />
  );
}
async function openMenu(number = '0042') {
  const trigger = screen.getByRole('button', {
    name: `Acciones de la cotización ${number}`,
  });
  fireEvent.pointerDown(trigger);
  fireEvent.mouseDown(trigger);
  fireEvent.click(trigger);
  await screen.findAllByRole('menuitem');
}
const itemNames = () =>
  screen.getAllByRole('menuitem').map((item) => item.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  auth.isViewer = false;
  perms.write = true;
  list.quotes = [];
  list.failed = false;
  builder.props = null;
  fetchMock.mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetchMock);
});

it('muestra número, total y estado', () => {
  show([quote({})]);
  expect(screen.getByText('0042')).toBeTruthy();
  expect(screen.getByText(/120/)).toBeTruthy();
  expect(screen.getByText('Enviada')).toBeTruthy();
  expect(screen.getByText('Válida hasta 01/01/2099')).toBeTruthy();
});

it('una enviada con valid_until pasado sale como Vencida y una en horas muestra la hora', () => {
  show([
    quote({
      valid_until: '2020-01-01T00:00:00Z',
      doc_settings: {
        valid_until_local: '2020-01-01T10:30',
        validity_unit: 'hours',
      },
    }),
  ]);
  expect(screen.getByText('Vencida')).toBeTruthy();
  expect(screen.getByText('Venció el 01/01/2020 10:30')).toBeTruthy();
});

it('vacío y fallo de carga', () => {
  const { unmount } = show([]);
  expect(screen.getByText('Sin cotizaciones')).toBeTruthy();
  unmount();
  list.failed = true;
  show([]);
  expect(
    screen.getByText('No se pudieron cargar las cotizaciones.')
  ).toBeTruthy();
});

// La tabla de §4.5.4 sin lo del PR 6 (aceptar y deshacer la aceptación).
const WITH_FILE = {
  hasNumber: true,
  hasFile: true,
  hasConversation: true,
  canWrite: true,
};
it.each([
  [
    'draft sin número',
    'draft',
    { ...WITH_FILE, hasNumber: false, hasFile: false },
    ['continue', 'delete'],
  ],
  [
    'draft con número',
    'draft',
    { ...WITH_FILE, hasFile: false },
    ['continue', 'void'],
  ],
  [
    'issued',
    'issued',
    WITH_FILE,
    ['sendAction', 'editAction', 'viewFile', 'void'],
  ],
  ['sent', 'sent', WITH_FILE, ['viewFile', 'resend', 'duplicate', 'void']],
  [
    'expired',
    'expired',
    WITH_FILE,
    ['viewFile', 'resend', 'duplicate', 'void'],
  ],
  ['accepted', 'accepted', WITH_FILE, ['viewFile', 'resend', 'duplicate']],
  ['voided con archivo', 'voided', WITH_FILE, ['viewFile', 'duplicate']],
  [
    'voided sin archivo',
    'voided',
    { ...WITH_FILE, hasFile: false },
    ['duplicate'],
  ],
  [
    'sent sin chat',
    'sent',
    { ...WITH_FILE, hasConversation: false },
    ['viewFile', 'void'],
  ],
] as const)(
  'las acciones dependen del estado: %s',
  (_name, status, context, expected) => {
    expect(quoteActions(status, context)).toEqual(expected);
  }
);

it('sin conversación no hay continuar, enviar, reenviar ni duplicar', () => {
  const actions = (status: Parameters<typeof quoteActions>[0]) =>
    quoteActions(status, {
      hasNumber: true,
      hasFile: true,
      hasConversation: false,
      canWrite: true,
    });
  for (const status of [
    'draft',
    'issued',
    'sent',
    'accepted',
    'voided',
  ] as const)
    for (const action of ['continue', 'sendAction', 'resend', 'duplicate'])
      expect(actions(status)).not.toContain(action);
});

it('sin permiso de escritura no hay acciones de cambio ni botón nuevo', async () => {
  perms.write = false;
  show([quote({})]);
  expect(screen.queryByRole('button', { name: 'Nueva cotización' })).toBeNull();
  await openMenu();
  expect(itemNames()).toEqual(['Ver archivo']);
});

it('un viewer tampoco puede cambiar nada', () => {
  auth.isViewer = true;
  show([quote({})]);
  expect(screen.queryByRole('button', { name: 'Nueva cotización' })).toBeNull();
});

it('Nueva cotización abre el cotizador vacío', () => {
  show([]);
  fireEvent.click(screen.getByRole('button', { name: 'Nueva cotización' }));
  expect(builder.props).toMatchObject({ quoteId: null, conversationId: 'c1' });
});

it('Reenviar abre el cotizador en el paso 3', async () => {
  show([quote({})]);
  await openMenu();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Reenviar' }));
  expect(builder.props).toMatchObject({ quoteId: 'q1', startAt: 'review' });
});

it('anular pide confirmación y llama a la ruta', async () => {
  show([quote({})]);
  await openMenu();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Anular' }));
  expect(await screen.findByText('¿Anular esta cotización?')).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Motivo (opcional)'), {
    target: { value: 'Cliente se arrepintió' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Anular cotización' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('/api/quotes/q1/void');
  expect(JSON.parse(init.body)).toEqual({ reason: 'Cliente se arrepintió' });
  await waitFor(() =>
    expect(toast.success).toHaveBeenCalledWith('Cotización anulada')
  );
  expect(list.reload).toHaveBeenCalled();
});

it('duplicar abre la nueva en el paso 1 y avisa de lo omitido', async () => {
  fetchMock.mockResolvedValue(
    Response.json(
      { quote: { id: 'q2' }, lines: [], dropped_lines: 2 },
      { status: 201 }
    )
  );
  show([quote({})]);
  await openMenu();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicar' }));
  await waitFor(() =>
    expect(builder.props).toMatchObject({ quoteId: 'q2', startAt: 'products' })
  );
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
    conversation_id: 'c1',
  });
  expect(toast.success).toHaveBeenCalledWith(
    'Cotización duplicada con los precios de hoy'
  );
  expect(toast.success).toHaveBeenCalledWith(
    '2 productos ya no están disponibles y no se copiaron.'
  );
});

it('eliminar un borrador sin número llama a DELETE', async () => {
  show([quote({ status: 'draft', number: null, file_path: null })]);
  await openMenu('Sin número');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Eliminar borrador' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  expect(fetchMock.mock.calls[0][0]).toBe('/api/quotes/q1');
  expect(fetchMock.mock.calls[0][1].method).toBe('DELETE');
  await waitFor(() =>
    expect(toast.success).toHaveBeenCalledWith('Borrador eliminado')
  );
});
