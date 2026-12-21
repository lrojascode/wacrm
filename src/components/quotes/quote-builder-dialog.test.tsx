import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderEs, type DbCall } from '@/components/contacts/testing';
import type { Message } from '@/types';
import {
  DEFAULT_QUOTE_SETTINGS,
  type Product,
  type QuoteSettings,
} from '@/lib/quotes/types';

const auth = vi.hoisted(() => ({
  user: { id: 'u1' },
  accountRole: 'supervisor' as string | null,
  defaultCurrency: 'PEN',
  canEditSettings: false,
  profile: { full_name: 'Luisa Perfil' } as { full_name: string | null } | null,
}));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const media = vi.hoisted(() => ({ mobile: false }));
vi.mock('@/hooks/use-media-query', () => ({
  useMediaQuery: () => media.mobile,
}));
const catalog = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock('@/hooks/use-products', () => ({
  useProducts: () => ({
    products: catalog.list,
    loading: false,
    failed: false,
    reload: vi.fn(),
  }),
}));
const quoteSettings = vi.hoisted(() => ({
  value: null as unknown as QuoteSettings,
}));
vi.mock('@/hooks/use-quote-settings', () => ({
  useQuoteSettings: () => ({
    settings: quoteSettings.value,
    loading: false,
    failed: false,
    reload: vi.fn(),
  }),
}));
const db = vi.hoisted(() => ({
  calls: [] as DbCall[],
  answer: (_call: DbCall): { data?: unknown } | undefined => undefined,
}));
vi.mock('@/lib/supabase/client', async () => {
  const { fakeDb } = await import('@/components/contacts/testing');
  const fake = fakeDb((call) => db.answer(call));
  db.calls = fake.calls;
  return {
    createClient: () => ({
      ...fake.client,
      storage: {
        from: (bucket: string) => ({
          getPublicUrl: (path: string) => ({
            data: { publicUrl: `https://files.test/${bucket}/${path}` },
          }),
        }),
      },
    }),
  };
});
vi.mock('@/components/inbox/pdf-pages', () => ({
  PdfPages: ({ url }: { url: string }) => (
    <div data-testid="pdf-viewer">{url}</div>
  ),
}));
const { QuoteBuilderDialog } = await import('./quote-builder-dialog');

const product = (
  id: string,
  name: string,
  price: number,
  extra: Partial<Product> = {}
): Product => ({
  id,
  account_id: 'a1',
  name,
  sku: null,
  description: null,
  unit_price: price,
  currency: 'PEN',
  unit: '',
  image_url: null,
  is_active: true,
  sort_order: 0,
  repurchase_days: null,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  ...extra,
});

const fetchMock = vi.fn();
let coverChanges: number[];
const onOpenChange = vi.fn();
const onCoverChange = vi.fn((px: number) => coverChanges.push(px));

function open(
  props: Partial<React.ComponentProps<typeof QuoteBuilderDialog>> = {}
) {
  return renderEs(
    <QuoteBuilderDialog
      open
      onOpenChange={onOpenChange}
      conversationId="c1"
      contact={{ id: 'k1', name: 'Ana', phone: '+51999000111' }}
      quoteId={null}
      onCoverChange={onCoverChange}
      {...props}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  coverChanges = [];
  db.calls.length = 0;
  db.answer = () => undefined;
  auth.accountRole = 'supervisor';
  media.mobile = false;
  catalog.list = [
    product('p1', 'Polo básico M', 39.9, { sku: 'POL-M' }),
    product('p2', 'Gorra', 15),
    product('p3', 'Taza', 9, { currency: 'USD' }),
  ];
  quoteSettings.value = {
    ...DEFAULT_QUOTE_SETTINGS,
    validity_unit: 'days',
    validity_amount: 7,
  };
  fetchMock.mockResolvedValue(
    Response.json(
      { quote: { id: 'q1', status: 'draft' }, lines: [] },
      { status: 201 }
    )
  );
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterEach(() => vi.unstubAllGlobals());

const option = (name: RegExp | string) => screen.findByRole('option', { name });
const qty = (name: string) =>
  screen.getByLabelText(`Cantidad ${name}`) as HTMLInputElement;
const next = () => screen.getByRole('button', { name: 'Siguiente' });

it('pulsar un producto dos veces deja una línea con cantidad 2', async () => {
  open();
  const polo = await option(/Polo básico M/);
  fireEvent.click(polo);
  fireEvent.click(polo);
  expect(qty('Polo básico M')).toHaveValue('2');
  expect(screen.getAllByLabelText(/^Cantidad Polo/)).toHaveLength(1);
});

it('un producto de otra moneda no se puede añadir', async () => {
  open();
  const taza = await option(/Taza/);
  expect(taza).toHaveAttribute('aria-disabled', 'true');
  expect(within(taza).getByText('Otra moneda')).toBeTruthy();
  fireEvent.click(taza);
  expect(screen.queryByLabelText(/^Cantidad Taza/)).toBeNull();
});

it('sin permiso de precios no hay campo de precio ni línea libre', async () => {
  auth.accountRole = 'agent';
  open();
  fireEvent.click(await option(/Polo básico M/));
  expect(
    screen.queryByRole('button', { name: 'Añadir línea libre' })
  ).toBeNull();
  expect(screen.queryByLabelText('Precio unitario Polo básico M')).toBeNull();
});

it('con permiso de precios hay línea libre y precio editable', async () => {
  open();
  fireEvent.click(await option(/Polo básico M/));
  expect(screen.getByLabelText('Precio unitario Polo básico M')).toHaveValue(
    '39.9'
  );
  fireEvent.click(screen.getByRole('button', { name: 'Añadir línea libre' }));
  expect(screen.getByLabelText('Concepto')).toBeTruthy();
});

it('el descuento se oculta si el tope es 0 y no puede cambiar precios', async () => {
  auth.accountRole = 'agent';
  open();
  fireEvent.click(await option(/Gorra/));
  expect(screen.queryByRole('button', { name: 'Siguiente' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Nota y vigencia' }));
  expect(await screen.findByLabelText('Nota')).toBeTruthy();
  expect(screen.queryByLabelText('Descuento')).toBeNull();
  expect(screen.getByRole('button', { name: 'Guardar borrador' })).toBeTruthy();
  // Sin descuento, el paso 1 salta el 2: el botón principal es la vista previa.
  expect(screen.getByRole('button', { name: 'Vista previa' })).toBeTruthy();
});

it('la vendedora sin permiso de precios no ve Importe fijo', async () => {
  auth.accountRole = 'agent';
  quoteSettings.value = { ...quoteSettings.value, max_discount_percent: 10 };
  open();
  fireEvent.click(await option(/Gorra/));
  fireEvent.click(next());
  const select = await screen.findByLabelText('Descuento');
  const labels = within(select)
    .getAllByRole('option')
    .map((o) => o.textContent);
  expect(labels).toEqual(['Sin descuento', 'Porcentaje (%)']);
  fireEvent.change(select, { target: { value: 'percent' } });
  expect(screen.getByText('Puedes descontar hasta 10 %.')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Valor del descuento'), {
    target: { value: '15' },
  });
  expect(screen.getByLabelText('Valor del descuento')).toHaveAttribute(
    'aria-invalid',
    'true'
  );
  expect(
    screen.getByRole('button', { name: 'Guardar borrador' })
  ).toBeDisabled();
});

it('los totales de pantalla salen de computeTotals', async () => {
  open();
  fireEvent.click(await option(/Polo básico M/));
  fireEvent.click(await option(/Gorra/));
  const footer = screen.getByText('Total').parentElement!;
  expect(footer).toHaveTextContent('S/ 54.90');
  fireEvent.click(next());
  fireEvent.change(await screen.findByLabelText('Descuento'), {
    target: { value: 'percent' },
  });
  fireEvent.change(screen.getByLabelText('Valor del descuento'), {
    target: { value: '10' },
  });
  expect(screen.getByText('Total').parentElement).toHaveTextContent('S/ 49.41');
  expect(screen.getByText(/Descuento: −S\/ 5\.49/)).toBeTruthy();
});

it('guardar envía cantidades y precios como cadenas', async () => {
  open();
  fireEvent.click(await option(/Polo básico M/));
  fireEvent.change(qty('Polo básico M'), { target: { value: '1,5' } });
  fireEvent.change(screen.getByLabelText('Precio unitario Polo básico M'), {
    target: { value: '40' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar borrador' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  expect(fetchMock.mock.calls[0][0]).toBe('/api/quotes');
  const init = fetchMock.mock.calls[0][1] as RequestInit;
  expect(init.method).toBe('POST');
  expect(JSON.parse(init.body as string)).toEqual({
    contact_id: 'k1',
    conversation_id: 'c1',
    note: null,
    discount_type: 'none',
    discount_value: '0',
    validity_unit: 'days',
    validity_amount: 7,
    lines: [{ product_id: 'p1', quantity: '1.5', unit_price: '40' }],
  });
  await waitFor(() =>
    expect(toast.success).toHaveBeenCalledWith('Borrador guardado')
  );
});

it('un precio igual al de catálogo viaja como null', async () => {
  open();
  fireEvent.click(await option(/Gorra/));
  fireEvent.click(screen.getByRole('button', { name: 'Guardar borrador' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  const body = JSON.parse(
    (fetchMock.mock.calls[0][1] as RequestInit).body as string
  );
  expect(body.lines).toEqual([
    { product_id: 'p2', quantity: '1', unit_price: null },
  ]);
});

it('un error del servidor se muestra con el texto del código', async () => {
  fetchMock.mockResolvedValue(
    Response.json({ code: 'quote_price_locked' }, { status: 403 })
  );
  open();
  fireEvent.click(await option(/Gorra/));
  fireEvent.click(screen.getByRole('button', { name: 'Guardar borrador' }));
  expect(
    await screen.findByText(
      'No tienes permiso para cambiar precios ni añadir líneas libres.'
    )
  ).toBeTruthy();
});

it('cerrar sin cambios cierra directo', async () => {
  open();
  await option(/Gorra/);
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it('cerrar con cambios pide confirmación', async () => {
  open();
  fireEvent.click(await option(/Gorra/));
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(screen.getByText('¿Descartar los cambios?')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Seguir editando' }));
  expect(screen.queryByText('¿Descartar los cambios?')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
  fireEvent.click(screen.getByRole('button', { name: 'Descartar' }));
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it('reabre el borrador propio de este chat', async () => {
  db.answer = (call) => {
    if (call.table === 'quotes')
      return {
        data: [
          {
            id: 'q9',
            status: 'draft',
            currency: 'PEN',
            note: 'Entrega el lunes',
            discount_type: 'none',
            discount_value: 0,
            validity_unit: 'hours',
            validity_amount: 48,
          },
        ],
      };
    if (call.table === 'quote_lines')
      return {
        data: [
          {
            id: 'l1',
            quote_id: 'q9',
            position: 1,
            product_id: 'p2',
            name: 'Gorra',
            sku: null,
            description: null,
            unit: '',
            quantity: 3,
            list_price: 15,
            unit_price: 15,
            line_total: 45,
          },
        ],
      };
    return undefined;
  };
  open();
  expect(
    await screen.findByText('Estás continuando un borrador de este chat.')
  ).toBeTruthy();
  expect(qty('Gorra')).toHaveValue('3');
  const own = db.calls.find((c) => c.table === 'quotes')!;
  expect(own.filters).toContainEqual(['eq', 'conversation_id', 'c1']);
  expect(own.filters).toContainEqual(['eq', 'created_by', 'u1']);
  expect(own.filters).toContainEqual(['in', 'status', ['draft', 'issued']]);
  // Guardar es una edición del mismo borrador.
  fireEvent.change(qty('Gorra'), { target: { value: '4' } });
  fetchMock.mockResolvedValue(
    Response.json({ quote: { id: 'q9', status: 'draft' }, lines: [] })
  );
  fireEvent.click(screen.getByRole('button', { name: 'Guardar borrador' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  expect(fetchMock.mock.calls[0][0]).toBe('/api/quotes/q9');
  expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('PUT');
  // «Empezar de cero» vacía el formulario sin borrar nada.
  fireEvent.click(screen.getByRole('button', { name: 'Empezar de cero' }));
  expect(screen.queryByLabelText('Cantidad Gorra')).toBeNull();
  expect(fetchMock).toHaveBeenCalledOnce();
});

it('el paso 1 lleva al 2 con Siguiente y el indicador marca el paso actual', async () => {
  open();
  fireEvent.click(await option(/Gorra/));
  const steps = screen.getByRole('list', { name: 'Pasos de la cotización' });
  expect(
    within(steps).getByRole('button', { name: /Productos/ })
  ).toHaveAttribute('aria-current', 'step');
  fireEvent.click(next());
  await screen.findByLabelText('Nota');
  expect(
    within(steps).getByRole('button', { name: /Ajustes/ })
  ).toHaveAttribute('aria-current', 'step');
  expect(
    within(steps).getByRole('button', { name: /Productos/ })
  ).not.toHaveAttribute('aria-current');
  expect(screen.getByText('1 producto')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cambiar productos' }));
  expect(
    within(steps).getByRole('button', { name: /Productos/ })
  ).toHaveAttribute('aria-current', 'step');
});

it('la vigencia cambia de días a horas y conserva el número si cabe', async () => {
  open();
  fireEvent.click(await option(/Gorra/));
  fireEvent.click(next());
  const amount = await screen.findByLabelText('Cantidad de la vigencia');
  const unit = screen.getByLabelText('Unidad de la vigencia');
  expect(amount).toHaveValue('7');
  fireEvent.change(unit, { target: { value: 'hours' } });
  expect(amount).toHaveValue('7');
  fireEvent.change(unit, { target: { value: 'days' } });
  fireEvent.change(amount, { target: { value: '400' } });
  fireEvent.change(unit, { target: { value: 'hours' } });
  expect(amount).toHaveValue('720');
});

it('flechas y Intro en el buscador', async () => {
  open();
  const search = await screen.findByRole('combobox');
  await option(/Polo básico M/);
  const first = search.getAttribute('aria-activedescendant');
  fireEvent.keyDown(search, { key: 'ArrowDown' });
  const second = search.getAttribute('aria-activedescendant');
  expect(second).not.toBe(first);
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(screen.getByLabelText('Cantidad Gorra')).toHaveValue('1');
  fireEvent.change(search, { target: { value: 'polo' } });
  fireEvent.keyDown(search, { key: 'Escape' });
  expect(search).toHaveValue('');
});

function mobile() {
  media.mobile = true;
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList
  );
}

it('en móvil abre a media altura y pasar al paso 2 la pone completa', async () => {
  mobile();
  open();
  const dialog = await screen.findByRole('dialog');
  expect(screen.getByText('Paso 1 de 3')).toBeTruthy();
  expect(
    screen.queryByRole('list', { name: 'Pasos de la cotización' })
  ).toBeNull();
  // El asa de la hoja y el botón de la cabecera hacen lo mismo.
  const expanders = screen.getAllByRole('button', {
    name: 'Ver la cotización completa',
  });
  expect(expanders).toHaveLength(2);
  for (const button of expanders)
    expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(
    await screen.findByText('Cotización a media altura; el chat se ve arriba.')
  ).toBeTruthy();
  fireEvent.click(await option(/Gorra/));
  fireEvent.click(next());
  await screen.findByLabelText('Nota');
  expect(
    await screen.findByText('Cotización a pantalla completa.')
  ).toBeTruthy();
  expect(
    screen.getByRole('list', { name: 'Pasos de la cotización' })
  ).toBeTruthy();
  expect(dialog).toBeTruthy();
  // Volver al paso 1 recupera la media altura.
  fireEvent.click(screen.getByRole('button', { name: 'Cambiar productos' }));
  expect(
    await screen.findByText('Cotización a media altura; el chat se ve arriba.')
  ).toBeTruthy();
});

it('el foco en un campo a media altura la pone completa', async () => {
  mobile();
  open();
  await option(/Gorra/);
  expect(
    screen.getAllByRole('button', { name: 'Ver la cotización completa' })
  ).toHaveLength(2);
  act(() => screen.getByRole('combobox').focus());
  const lowered = await screen.findAllByRole('button', {
    name: 'Bajar la cotización para ver el chat',
  });
  for (const button of lowered)
    expect(button).toHaveAttribute('aria-expanded', 'true');
});

it('onCoverChange informa el alto a media altura y 0 al cerrar', async () => {
  mobile();
  let report: (() => void) | null = null;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        report = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const view = open();
  const dialog = await screen.findByRole('dialog');
  dialog.getBoundingClientRect = () => ({ height: 380 }) as DOMRect;
  await waitFor(() => expect(report).not.toBeNull());
  act(() => report!());
  await waitFor(() => expect(coverChanges).toContain(380));
  view.rerender(<div />);
  await waitFor(() => expect(coverChanges.at(-1)).toBe(0));
});

// ---- PR 3: vista previa y paso 3 ----

const savedQuote = (extra: Record<string, unknown> = {}) => ({
  id: 'q1',
  status: 'draft',
  number: null,
  revision: 1,
  currency: 'PEN',
  note: null,
  discount_type: 'none',
  discount_value: 0,
  validity_unit: 'days',
  validity_amount: 7,
  doc_settings: {},
  file_path: null,
  file_format: null,
  ...extra,
});
const savedLine = {
  id: 'l1',
  quote_id: 'q1',
  position: 1,
  product_id: 'p2',
  name: 'Gorra',
  sku: null,
  description: null,
  unit: '',
  quantity: 1,
  list_price: 15,
  unit_price: 15,
  line_total: 15,
};
const issuedBody = (replaced = 0, revision = 1) => ({
  quote: savedQuote({
    status: 'issued',
    number: 1,
    revision,
    file_path: 'quotes/q1.png',
    file_format: 'image',
  }),
  lines: [savedLine],
  file_url: 'https://files.test/q1.png',
  replaced_chars: replaced,
});
const calls = () =>
  fetchMock.mock.calls.map(
    ([url, init]) => `${(init as RequestInit)?.method ?? 'GET'} ${url}`
  );

function serverAnswers(
  issue: () => Response = () => Response.json(issuedBody())
) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/issue')) return issue();
    return Response.json(
      {
        quote: savedQuote({ revision: init?.method === 'PUT' ? 2 : 1 }),
        lines: [savedLine],
      },
      { status: init?.method === 'PUT' ? 200 : 201 }
    );
  });
}

async function toReview() {
  fireEvent.click(await option(/Gorra/));
  fireEvent.click(next());
  fireEvent.click(await screen.findByRole('button', { name: 'Vista previa' }));
  return screen.findByRole('img', { name: /Cotización N\.º 0001/ });
}

it('Vista previa guarda y luego pide el archivo', async () => {
  serverAnswers();
  open();
  await toReview();
  expect(calls()).toEqual(['POST /api/quotes', 'POST /api/quotes/q1/issue']);
  expect(
    screen.getByRole('list', { name: 'Pasos de la cotización' })
  ).toBeTruthy();
});

it('mientras genera, los botones están deshabilitados', async () => {
  let finish: (r: Response) => void = () => {};
  const pending = new Promise<Response>((resolve) => (finish = resolve));
  fetchMock.mockImplementation(async (url: string) =>
    url.endsWith('/issue')
      ? pending
      : Response.json(
          { quote: savedQuote(), lines: [savedLine] },
          { status: 201 }
        )
  );
  open();
  fireEvent.click(await option(/Gorra/));
  fireEvent.click(next());
  fireEvent.click(await screen.findByRole('button', { name: 'Vista previa' }));
  const live = await screen.findByText('Generando la cotización…');
  expect(live.closest('[aria-live="polite"]')).toBeTruthy();
  expect(
    screen.getByRole('button', { name: 'Guardar borrador' })
  ).toBeDisabled();
  expect(screen.getByRole('button', { name: /Vista previa/ })).toBeDisabled();
  await act(async () => finish(Response.json(issuedBody())));
  expect(
    await screen.findByRole('img', { name: /Cotización N\.º 0001/ })
  ).toBeTruthy();
  expect(screen.queryByText('Generando la cotización…')).toBeNull();
});

it('muestra la imagen que devolvió el servidor', async () => {
  serverAnswers();
  open();
  const image = await toReview();
  expect(image).toHaveAttribute('src', 'https://files.test/q1.png');
  const link = screen.getByRole('link', { name: 'Abrir archivo' });
  expect(link).toHaveAttribute('href', 'https://files.test/q1.png');
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  expect(screen.queryByRole('status', { name: /caracteres/ })).toBeNull();
});

it('avisa de los caracteres quitados', async () => {
  serverAnswers(() => Response.json(issuedBody(3)));
  open();
  await toReview();
  expect(
    screen.getByText(
      /Se quitaron 3 caracteres que el documento no puede mostrar/
    )
  ).toHaveAttribute('role', 'status');
});

it('un error al generar deja el paso en que estaba y muestra su texto', async () => {
  serverAnswers(() =>
    Response.json({ code: 'quote_render_failed' }, { status: 500 })
  );
  open();
  fireEvent.click(await option(/Gorra/));
  fireEvent.click(next());
  fireEvent.click(await screen.findByRole('button', { name: 'Vista previa' }));
  expect(await screen.findByText(/No se pudo generar el archivo/)).toBeTruthy();
  expect(screen.getByLabelText('Nota')).toBeTruthy();
  expect(screen.queryByRole('img')).toBeNull();
});

it('Editar vuelve al paso 1 sin llamar al servidor', async () => {
  serverAnswers();
  open();
  await toReview();
  fetchMock.mockClear();
  fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
  expect(await screen.findByRole('combobox')).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('si nada cambió, volver al paso 3 no regenera', async () => {
  serverAnswers();
  open();
  await toReview();
  fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Siguiente' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Vista previa' }));
  expect(
    await screen.findByRole('img', { name: /Cotización N\.º 0001/ })
  ).toBeTruthy();
  expect(calls()).toEqual(['POST /api/quotes', 'POST /api/quotes/q1/issue']);
});

it('cambiar la vigencia en el paso 3 avisa, deshabilita lo que sigue y Actualizar vista previa guarda y regenera con el mismo número', async () => {
  serverAnswers();
  open();
  await toReview();
  fetchMock.mockClear();
  serverAnswers(() => Response.json(issuedBody(0, 2)));
  const amount = screen.getByLabelText('Cantidad de la vigencia');
  fireEvent.change(amount, { target: { value: '10' } });
  expect(
    screen.getByText(
      'Cambiaste la vigencia. Actualiza la vista previa antes de enviar.'
    )
  ).toBeTruthy();
  fireEvent.click(
    screen.getByRole('button', { name: 'Actualizar vista previa' })
  );
  await waitFor(() =>
    expect(calls()).toEqual(['PUT /api/quotes/q1', 'POST /api/quotes/q1/issue'])
  );
  const put = JSON.parse(
    (fetchMock.mock.calls[0][1] as RequestInit).body as string
  );
  expect(put.validity_amount).toBe(10);
  await waitFor(() =>
    expect(
      screen.queryByText(
        'Cambiaste la vigencia. Actualiza la vista previa antes de enviar.'
      )
    ).toBeNull()
  );
  expect(
    screen.getByRole('img', { name: /Cotización N\.º 0001/ })
  ).toBeTruthy();
});

const manyLines = (n: number) => (call: DbCall) => {
  if (call.table === 'quotes') return { data: [savedQuote()] };
  if (call.table === 'quote_lines')
    return {
      data: Array.from({ length: n }, (_, i) => ({
        ...savedLine,
        id: `l${i}`,
        position: i + 1,
        product_id: null,
        name: `Servicio ${i + 1}`,
      })),
    };
  return undefined;
};

it('con 60 líneas no deja añadir más', async () => {
  db.answer = manyLines(60);
  open();
  expect(
    await screen.findByText('Una cotización admite hasta 60 productos.')
  ).toBeTruthy();
  expect(screen.getByRole('combobox')).toBeDisabled();
});

it('con 16 líneas todavía deja añadir', async () => {
  db.answer = manyLines(16);
  open();
  await screen.findByDisplayValue('Servicio 16');
  expect(
    screen.queryByText('Una cotización admite hasta 60 productos.')
  ).toBeNull();
  expect(screen.getByRole('combobox')).toBeEnabled();
});

it('con 16 líneas avisa de que irá en PDF', async () => {
  db.answer = manyLines(16);
  open();
  expect(
    await screen.findByText('Con más de 15 productos se enviará como PDF.')
  ).toBeTruthy();
});

it('con 15 líneas no avisa', async () => {
  db.answer = manyLines(15);
  open();
  await screen.findByDisplayValue('Servicio 15');
  expect(screen.queryByText(/se enviará como PDF/)).toBeNull();
});

it('si el formato ya es PDF no avisa', async () => {
  quoteSettings.value = { ...quoteSettings.value, format: 'pdf' };
  db.answer = manyLines(16);
  open();
  await screen.findByDisplayValue('Servicio 16');
  expect(screen.queryByText(/se enviará como PDF/)).toBeNull();
});

it('un PDF se muestra con el visor', async () => {
  serverAnswers(() =>
    Response.json({
      ...issuedBody(),
      quote: savedQuote({
        status: 'issued',
        number: 1,
        file_path: 'quotes/q1.pdf',
        file_format: 'pdf',
      }),
      file_url: 'https://files.test/q1.pdf',
    })
  );
  open();
  fireEvent.click(await option(/Gorra/));
  fireEvent.click(next());
  fireEvent.click(await screen.findByRole('button', { name: 'Vista previa' }));
  expect(await screen.findByTestId('pdf-viewer')).toHaveTextContent(
    'https://files.test/q1.pdf'
  );
  // Marco de alto fijo que no se desplaza: si se desplazara, su barra
  // aparecería al dibujar la página, cambiaría el ancho y el PDF parpadearía.
  const frame = screen.getByTestId('pdf-viewer').closest('[data-pdf-frame]');
  expect(frame).toHaveClass('h-[60vh]');
  expect(frame).not.toHaveClass('overflow-y-auto');
  expect(
    screen.queryByRole('img', { name: /Cotización N\.º 0001/ })
  ).toBeNull();
  expect(screen.getByRole('link', { name: 'Abrir archivo' })).toHaveAttribute(
    'href',
    'https://files.test/q1.pdf'
  );
});

it('en móvil el paso 3 pone la hoja completa y bloqueada', async () => {
  mobile();
  serverAnswers();
  open();
  fireEvent.click(await option(/Gorra/));
  fireEvent.click(next());
  fireEvent.click(await screen.findByRole('button', { name: 'Vista previa' }));
  await screen.findByRole('img', { name: /Cotización N\.º 0001/ });
  expect(
    await screen.findByText('Cotización a pantalla completa.')
  ).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: 'Ver la cotización completa' })
  ).toBeNull();
  expect(
    screen.queryByRole('button', {
      name: 'Bajar la cotización para ver el chat',
    })
  ).toBeNull();
});

// ---- PR 5: envío desde el chat ----

const reviewQuote = (extra: Record<string, unknown> = {}) =>
  savedQuote({
    status: 'issued',
    number: 42,
    customer_name: 'Ana',
    total: 15,
    file_path: 'quotes/q1.png',
    file_format: 'image',
    doc_settings: {
      locale: 'es',
      seller_name: 'Luis',
      validity_unit: 'days',
      valid_until_local: '2026-12-30T10:30',
    },
    ...extra,
  });

/** Abre una cotización ya emitida directamente en el paso 3. */
function openReview(
  extra: Record<string, unknown> = {},
  props: Partial<React.ComponentProps<typeof QuoteBuilderDialog>> = {}
) {
  db.answer = (call) => {
    if (call.table === 'quotes') return { data: [reviewQuote(extra)] };
    if (call.table === 'quote_lines') return { data: [savedLine] };
    return undefined;
  };
  return open({
    quoteId: 'q1',
    startAt: 'review',
    sessionExpired: false,
    ...props,
  });
}

const sendButton = () => screen.findByRole('button', { name: 'Enviar' });
const sentMessage = { id: 'm1', content_type: 'image', content_text: 'hola' };
const sendCalls = () =>
  fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/send'));
const sendBody = (index: number) =>
  JSON.parse((sendCalls()[index][1] as RequestInit).body as string);

it('reabrir en el paso 3 usa la URL pública y no llama al servidor', async () => {
  openReview();
  const image = await screen.findByRole('img', {
    name: /Cotización N\.º 0042/,
  });
  expect(image).toHaveAttribute(
    'src',
    'https://files.test/chat-media/quotes/q1.png'
  );
  expect(fetchMock).not.toHaveBeenCalled();
  expect(
    screen.queryByPlaceholderText('Buscar producto por nombre o código')
  ).toBeNull();
});

it('el mensaje viene relleno con la plantilla', async () => {
  openReview();
  const caption = (await screen.findByLabelText(
    'Mensaje'
  )) as HTMLTextAreaElement;
  // La plantilla estándar cambia de idioma; las cinco variables, no.
  expect(caption.value).toContain('Ana');
  expect(caption.value).toContain('0042');
  expect(caption.value).toContain('30/12/2026');
  expect(caption.value).toContain('Luis');
  expect(caption.value).not.toContain('{{');
  expect(caption).toHaveAttribute('maxLength', '1024');
  expect(screen.getByText(`${caption.value.length} de 1024`)).toBeTruthy();
});

it('la plantilla de la empresa manda sobre la de por defecto', async () => {
  quoteSettings.value = {
    ...quoteSettings.value,
    caption_template: 'Buenas {{nombre}}, cotización {{numero}}',
  };
  openReview();
  expect(
    await screen.findByDisplayValue('Buenas Ana, cotización 0042')
  ).toBeTruthy();
});

it('Enviar se deshabilita mientras envía: dos clics, un solo fetch', async () => {
  let finish: (r: Response) => void = () => {};
  fetchMock.mockImplementation(
    () => new Promise<Response>((resolve) => (finish = resolve))
  );
  openReview();
  const button = await sendButton();
  fireEvent.click(button);
  fireEvent.click(button);
  expect(sendCalls()).toHaveLength(1);
  expect(
    await screen.findByRole('button', { name: /Enviando/ })
  ).toBeDisabled();
  await act(async () =>
    finish(Response.json({ success: true, message: sentMessage }))
  );
});

it('al enviarse llama a onSent con el mensaje, avisa y se cierra', async () => {
  fetchMock.mockResolvedValue(
    Response.json({ success: true, message: sentMessage })
  );
  const onSent = vi.fn();
  const onChanged = vi.fn();
  openReview({}, { onSent, onChanged });
  const caption = (await screen.findByLabelText(
    'Mensaje'
  )) as HTMLTextAreaElement;
  fireEvent.change(caption, { target: { value: 'Te la mando' } });
  fireEvent.click(await sendButton());
  await waitFor(() => expect(onSent).toHaveBeenCalledWith(sentMessage));
  expect(onChanged).toHaveBeenCalled();
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(toast.success).toHaveBeenCalledWith('Cotización enviada');
  const [url, init] = sendCalls()[0];
  expect(url).toBe('/api/quotes/q1/send');
  expect((init as RequestInit).method).toBe('POST');
  expect(sendBody(0).caption).toBe('Te la mando');
  expect(typeof sendBody(0).idempotency_key).toBe('string');
});

it('un 504 conserva la clave y un 502 la cambia', async () => {
  fetchMock
    .mockResolvedValueOnce(
      Response.json({ code: 'idempotency_in_progress' }, { status: 504 })
    )
    .mockResolvedValueOnce(
      Response.json(
        { error: 'Bad number', code: 'meta_error' },
        { status: 502 }
      )
    )
    .mockResolvedValueOnce(
      Response.json({ code: 'meta_error', error: 'x' }, { status: 502 })
    );
  openReview();
  fireEvent.click(await sendButton());
  expect(
    await screen.findByText(
      /WhatsApp no confirmó el envío y puede que haya llegado/
    )
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  expect(
    await screen.findByText('WhatsApp rechazó el envío: Bad number')
  ).toBeTruthy();
  expect(sendBody(1).idempotency_key).toBe(sendBody(0).idempotency_key);
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  await waitFor(() => expect(sendCalls()).toHaveLength(3));
  expect(sendBody(2).idempotency_key).not.toBe(sendBody(1).idempotency_key);
  // Nada se cierra ni se avisa de enviado.
  expect(onOpenChange).not.toHaveBeenCalled();
});

it('un error de red conserva la clave', async () => {
  fetchMock
    .mockRejectedValueOnce(new TypeError('network'))
    .mockResolvedValueOnce(
      Response.json({ success: true, message: sentMessage })
    );
  openReview();
  fireEvent.click(await sendButton());
  expect(await screen.findByText(/no confirmó el envío/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  await waitFor(() => expect(sendCalls()).toHaveLength(2));
  expect(sendBody(1).idempotency_key).toBe(sendBody(0).idempotency_key);
});

it('un 429 avisa de demasiados intentos', async () => {
  fetchMock.mockResolvedValue(Response.json({}, { status: 429 }));
  openReview();
  fireEvent.click(await sendButton());
  expect(
    await screen.findByText('Demasiados intentos seguidos. Espera un momento.')
  ).toBeTruthy();
});

it('con la ventana cerrada no se puede enviar y se ofrece la plantilla', async () => {
  const onOpenTemplates = vi.fn();
  openReview({}, { sessionExpired: true, onOpenTemplates });
  expect(
    await screen.findByText(/La ventana de 24 horas está cerrada: WhatsApp/)
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Enviar plantilla' }));
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(onOpenTemplates).toHaveBeenCalledOnce();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('sin onOpenTemplates no hay botón de plantilla', async () => {
  openReview({}, { sessionExpired: true });
  await screen.findByText(/La ventana de 24 horas está cerrada/);
  expect(screen.queryByRole('button', { name: 'Enviar plantilla' })).toBeNull();
});

it('si no se sabe, averigua la ventana con el último mensaje del cliente', async () => {
  const recent = new Date(Date.now() - 3 * 3600_000).toISOString();
  const stale = new Date(Date.now() - 25 * 3600_000).toISOString();
  const answer = (created_at: string) => (call: DbCall) => {
    if (call.table === 'quotes') return { data: [reviewQuote()] };
    if (call.table === 'quote_lines') return { data: [savedLine] };
    if (call.table === 'messages') return { data: [{ created_at }] };
    return undefined;
  };
  db.answer = answer(stale);
  const first = open({ quoteId: 'q1', startAt: 'review' });
  expect(
    await screen.findByText(/La ventana de 24 horas está cerrada/)
  ).toBeTruthy();
  first.unmount();
  db.answer = answer(recent);
  open({ quoteId: 'q1', startAt: 'review' });
  await screen.findByLabelText('Mensaje');
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeEnabled()
  );
  expect(screen.queryByText(/La ventana de 24 horas está cerrada/)).toBeNull();
});

it('un 409 de ventana cerrada hace aparecer el aviso', async () => {
  fetchMock.mockResolvedValue(
    Response.json({ code: 'quote_window_closed' }, { status: 409 })
  );
  openReview();
  fireEvent.click(await sendButton());
  expect(
    await screen.findByText(/La ventana de 24 horas está cerrada: WhatsApp/)
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
});

it('una enviada se reabre en el paso 3, con la vigencia como texto y sin Editar', async () => {
  openReview({ status: 'sent', sent_at: '2026-12-21T10:00:00Z' });
  expect(await screen.findByText('Válida hasta 30/12/2026')).toBeTruthy();
  expect(screen.queryByLabelText('Cantidad de la vigencia')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Editar' })).toBeNull();
  expect(
    screen.queryByRole('list', { name: 'Pasos de la cotización' })
  ).toBeNull();
  expect(screen.getByRole('button', { name: 'Enviar' })).toBeEnabled();
});

it('una emitida sí deja editar la vigencia y volver al paso 1', async () => {
  openReview();
  expect(await screen.findByLabelText('Cantidad de la vigencia')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Editar' })).toBeTruthy();
});

// ── PR 5b: franja y propuesta ────────────────────────────────────────────
const said = (id: string, text: string, at: string): Message =>
  ({
    id,
    conversation_id: 'c1',
    sender_type: 'customer',
    content_type: 'text',
    content_text: text,
    created_at: at,
    status: 'delivered',
  }) as Message;
// Lima es UTC-5: 15:05Z son las 10:05.
const asked = [
  said('m1', 'quiero 2 polos basicos M', '2026-12-21T15:05:00Z'),
  said('m2', 'y una gorra', '2026-12-21T15:09:00Z'),
];
const onSourceChange = vi.fn();
const fromMessage = (
  props: Partial<React.ComponentProps<typeof QuoteBuilderDialog>> = {}
) =>
  open({
    sourceMessages: asked,
    fromMessageId: 'm2',
    onSourceChange,
    ...props,
  });
const badges = () => screen.queryAllByText('Propuesto');
const savedDraft = (call: DbCall) => {
  if (call.table === 'quotes')
    return {
      data: [
        {
          id: 'q9',
          status: 'draft',
          currency: 'PEN',
          note: null,
          discount_type: 'none',
          discount_value: 0,
          validity_unit: 'days',
          validity_amount: 7,
        },
      ],
    };
  if (call.table === 'quote_lines')
    return {
      data: [
        {
          id: 'l1',
          quote_id: 'q9',
          position: 1,
          product_id: 'p2',
          name: 'Gorra',
          sku: null,
          description: null,
          unit: '',
          quantity: 3,
          list_price: 15,
          unit_price: 15,
          line_total: 45,
        },
      ],
    };
  return undefined;
};

it('desde un mensaje propone la racha y marca las líneas', async () => {
  fromMessage();
  expect(
    await screen.findByText('Propuesto desde 2 mensajes de Ana (10:05–10:09).')
  ).toBeTruthy();
  expect(qty('Polo básico M')).toHaveValue('2');
  expect(qty('Gorra')).toHaveValue('1');
  expect(badges()).toHaveLength(2);
  expect(onSourceChange).toHaveBeenCalledWith(['m1', 'm2']);
  // Todo salió de lo que ya estaba cargado: ninguna petición nueva.
  expect(fetchMock).not.toHaveBeenCalled();
  // Una propuesta sin tocar cuenta como cambio.
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
  expect(screen.getByText('¿Descartar los cambios?')).toBeTruthy();
});

it('tocar una línea le quita la marca', async () => {
  fromMessage();
  await screen.findByText(/Propuesto desde 2 mensajes/);
  fireEvent.change(qty('Gorra'), { target: { value: '2' } });
  expect(badges()).toHaveLength(1);
  fireEvent.click(screen.getByLabelText('Añadir uno de Polo básico M'));
  expect(badges()).toHaveLength(0);
});

it('Quitar propuesta deja solo lo tocado o añadido y devuelve el foco al buscador', async () => {
  fromMessage();
  await screen.findByText(/Propuesto desde 2 mensajes/);
  fireEvent.change(qty('Polo básico M'), { target: { value: '5' } });
  onSourceChange.mockClear();
  fireEvent.click(screen.getByRole('button', { name: 'Quitar propuesta' }));
  expect(qty('Polo básico M')).toHaveValue('5');
  expect(screen.queryByLabelText('Cantidad Gorra')).toBeNull();
  expect(screen.queryByText(/Propuesto desde/)).toBeNull();
  expect(screen.getByText('Propuesta quitada.')).toBeTruthy();
  expect(screen.getByRole('combobox')).toHaveFocus();
  expect(onSourceChange).toHaveBeenCalledWith([]);
});

it('un mensaje sin productos avisa y deja el formulario vacío', async () => {
  fromMessage({
    sourceMessages: [said('m3', 'hola, buenas tardes', '2026-12-21T15:11:00Z')],
    fromMessageId: 'm3',
  });
  expect(
    await screen.findByText(
      'No encontré productos en este mensaje. Búscalos abajo.'
    )
  ).toBeTruthy();
  expect(screen.queryByLabelText(/^Cantidad /)).toBeNull();
  expect(onSourceChange).not.toHaveBeenCalledWith(
    expect.arrayContaining(['m3'])
  );
});

it('con borrador previo pregunta y Cancelar cierra', async () => {
  db.answer = savedDraft;
  fromMessage();
  expect(
    await screen.findByText('Ya tienes un borrador en este chat')
  ).toBeTruthy();
  expect(
    screen.getByText('¿Lo sustituyes por lo que pidió el cliente a las 10:09?')
  ).toBeTruthy();
  // Solo se ve la pregunta, no el formulario.
  expect(screen.queryByRole('combobox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it('con borrador previo, Seguir con el borrador lo carga sin propuesta', async () => {
  db.answer = savedDraft;
  fromMessage();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Seguir con el borrador' })
  );
  expect(qty('Gorra')).toHaveValue('3');
  expect(screen.queryByLabelText('Cantidad Polo básico M')).toBeNull();
  expect(badges()).toHaveLength(0);
  expect(screen.queryByText(/Propuesto desde/)).toBeNull();
  expect(onSourceChange).not.toHaveBeenCalledWith(['m1', 'm2']);
});

it('con borrador previo, Sustituir conserva el id y guarda con PUT sin la marca', async () => {
  db.answer = savedDraft;
  fromMessage();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Sustituir el borrador' })
  );
  expect(qty('Polo básico M')).toHaveValue('2');
  expect(screen.queryByLabelText('Cantidad Gorra')).toBeTruthy();
  expect(qty('Gorra')).toHaveValue('1');
  expect(onSourceChange).toHaveBeenCalledWith(['m1', 'm2']);
  fetchMock.mockResolvedValue(
    Response.json({ quote: { id: 'q9', status: 'draft' }, lines: [] })
  );
  fireEvent.click(screen.getByRole('button', { name: 'Guardar borrador' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  expect(fetchMock.mock.calls[0][0]).toBe('/api/quotes/q9');
  const init = fetchMock.mock.calls[0][1] as RequestInit;
  expect(init.method).toBe('PUT');
  // La marca vive solo en el navegador.
  expect(init.body as string).not.toContain('proposed');
  expect(JSON.parse(init.body as string).lines).toEqual([
    { product_id: 'p1', quantity: '2', unit_price: null },
    { product_id: 'p2', quantity: '1', unit_price: null },
  ]);
});

it('la propuesta no viaja al servidor al crear', async () => {
  fromMessage();
  await screen.findByText(/Propuesto desde 2 mensajes/);
  fireEvent.click(screen.getByRole('button', { name: 'Guardar borrador' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  expect(fetchMock.mock.calls[0][0]).toBe('/api/quotes');
  expect((fetchMock.mock.calls[0][1] as RequestInit).body).not.toContain(
    'proposed'
  );
});

it('cerrar llama a onSourceChange([])', async () => {
  fromMessage();
  await screen.findByText(/Propuesto desde 2 mensajes/);
  onSourceChange.mockClear();
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
  fireEvent.click(screen.getByRole('button', { name: 'Descartar' }));
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(onSourceChange).toHaveBeenLastCalledWith([]);
});

it('sin mensaje elegido muestra la franja pero no propone', async () => {
  open({ sourceMessages: asked, onSourceChange });
  const group = await screen.findByRole('group', {
    name: 'Lo que pidió Ana (2 mensajes)',
  });
  expect(group).toHaveTextContent('quiero 2 polos basicos M');
  expect(screen.queryByLabelText(/^Cantidad /)).toBeNull();
  expect(badges()).toHaveLength(0);
});

it('sin sourceMessages no hay franja ni propuesta', async () => {
  open({ fromMessageId: 'm2' });
  await option(/Gorra/);
  expect(screen.queryByText(/Lo que pidió/)).toBeNull();
  expect(screen.queryByText(/Propuesto desde/)).toBeNull();
  expect(screen.queryByLabelText(/^Cantidad /)).toBeNull();
});

it('a media altura no hay franja, pero sí el aviso de propuesta', async () => {
  media.mobile = true;
  fromMessage();
  expect(
    await screen.findByText(/Propuesto desde 2 mensajes de Ana/)
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Quitar propuesta' })).toBeTruthy();
  expect(screen.queryByText(/Lo que pidió/)).toBeNull();
});

it('a media altura sin propuesta no se pinta la franja', async () => {
  media.mobile = true;
  open({ sourceMessages: asked, onSourceChange });
  await option(/Gorra/);
  expect(screen.queryByText(/Lo que pidió/)).toBeNull();
});

it('en Ajustes salen el cliente y el asesor: el nombre guardado manda sobre el del perfil', async () => {
  db.answer = (call) =>
    call.table === 'quote_sellers'
      ? { data: { name: 'Luisa Guardada' } }
      : undefined;
  open();
  fireEvent.click(await option(/Gorra/));
  fireEvent.click(next());
  expect(
    await screen.findByRole('textbox', { name: 'Nombre del cliente' })
  ).toHaveValue('Ana');
  await waitFor(() =>
    expect(
      screen.getByRole('textbox', { name: 'Nombre del asesor' })
    ).toHaveValue('Luisa Guardada')
  );
});

it('sin nombre guardado, el asesor es el del perfil', async () => {
  open();
  fireEvent.click(await option(/Gorra/));
  fireEvent.click(next());
  await waitFor(() =>
    expect(
      screen.getByRole('textbox', { name: 'Nombre del asesor' })
    ).toHaveValue('Luisa Perfil')
  );
});

it('lo escrito en Ajustes viaja al generar; lo que no se toca, no', async () => {
  serverAnswers();
  open();
  fireEvent.click(await option(/Gorra/));
  fireEvent.click(next());
  fireEvent.change(
    await screen.findByRole('textbox', { name: 'Nombre del cliente' }),
    { target: { value: 'Ana María Torres' } }
  );
  fireEvent.click(screen.getByRole('button', { name: 'Vista previa' }));
  await screen.findByRole('img', { name: /Cotización N\.º 0001/ });
  const issue = fetchMock.mock.calls.find(([url]) =>
    String(url).endsWith('/issue')
  );
  expect(JSON.parse(String((issue?.[1] as RequestInit).body))).toEqual({
    customer_name: 'Ana María Torres',
    format: 'image',
  });
});

it('en Ajustes se elige imagen o PDF, y viaja al generar', async () => {
  serverAnswers();
  open();
  fireEvent.click(await option(/Gorra/));
  fireEvent.click(next());
  const image = await screen.findByRole('radio', { name: 'Imagen' });
  const pdf = screen.getByRole('radio', { name: 'PDF' });
  expect(image).toBeChecked();
  fireEvent.click(pdf);
  expect(pdf).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Vista previa' }));
  await waitFor(() =>
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).endsWith('/issue'))
    ).toBe(true)
  );
  const issue = fetchMock.mock.calls.find(([url]) =>
    String(url).endsWith('/issue')
  );
  expect(JSON.parse(String((issue?.[1] as RequestInit).body))).toMatchObject({
    format: 'pdf',
  });
});

it('el formato de Ajustes de la empresa es el de partida', async () => {
  quoteSettings.value = { ...quoteSettings.value, format: 'pdf' };
  open();
  fireEvent.click(await option(/Gorra/));
  fireEvent.click(next());
  expect(await screen.findByRole('radio', { name: 'PDF' })).toBeChecked();
});

it('con más de 15 productos solo se puede PDF', async () => {
  db.answer = manyLines(16);
  open();
  await screen.findByDisplayValue('Servicio 16');
  fireEvent.click(next());
  expect(await screen.findByRole('radio', { name: 'Imagen' })).toBeDisabled();
  expect(screen.getByRole('radio', { name: 'PDF' })).toBeChecked();
});
