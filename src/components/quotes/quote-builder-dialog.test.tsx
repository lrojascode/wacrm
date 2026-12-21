import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderEs, type DbCall } from '@/components/contacts/testing';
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
  return { createClient: () => fake.client };
});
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
  expect(screen.queryByRole('button', { name: 'Vista previa' })).toBeNull();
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
  expect(screen.getByText('Paso 1 de 2')).toBeTruthy();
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
