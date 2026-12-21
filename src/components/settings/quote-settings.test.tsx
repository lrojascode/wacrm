import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import { DEFAULT_QUOTE_SETTINGS, type QuoteSettings } from '@/lib/quotes/types';

const auth = vi.hoisted(() => ({
  canEditSettings: true,
  profile: { full_name: 'Luisa Perfil' } as { full_name: string | null } | null,
}));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const hook = vi.hoisted(() => ({
  settings: null as unknown as QuoteSettings,
  reload: vi.fn(),
}));
vi.mock('@/hooks/use-quote-settings', () => ({
  useQuoteSettings: () => ({
    settings: hook.settings,
    loading: false,
    failed: false,
    reload: hook.reload,
  }),
}));
const seller = vi.hoisted(() => ({
  saved: null as string | null,
  reload: vi.fn(),
}));
vi.mock('@/hooks/use-seller-name', () => ({
  useSellerName: () => ({
    saved: seller.saved,
    loading: false,
    reload: seller.reload,
  }),
}));
const { QuoteSettingsPanel } = await import('./quote-settings');

const fetchMock = vi.fn();
const next = { number: 1 };
beforeEach(() => {
  vi.clearAllMocks();
  auth.canEditSettings = true;
  hook.settings = DEFAULT_QUOTE_SETTINGS;
  seller.saved = null;
  next.number = 1;
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
    url === '/api/quotes/numbering'
      ? Response.json({
          next_number:
            init?.method === 'PUT'
              ? JSON.parse(String(init.body)).next_number
              : next.number,
        })
      : Response.json({ settings: {}, name: null })
  );
  vi.stubGlobal('fetch', fetchMock);
});

const callsTo = (url: string, method = 'PUT') =>
  fetchMock.mock.calls.filter(
    ([u, init]) => u === url && (init as RequestInit)?.method === method
  );
const settingsCalls = () => callsTo('/api/quotes/settings');
const sent = () =>
  JSON.parse((settingsCalls()[0][1] as RequestInit).body as string);

it('sin fila muestra los valores por defecto', () => {
  renderEs(<QuoteSettingsPanel />);
  expect(screen.getByLabelText('Cantidad de la vigencia')).toHaveValue('24');
  expect(screen.getByLabelText('Unidad de la vigencia')).toHaveValue('hours');
  expect(screen.getByLabelText('Quién puede cambiar precios')).toHaveValue(
    'supervisor'
  );
  expect(
    screen.getByLabelText('Descuento máximo para los demás (%)')
  ).toHaveValue('0');
  expect(screen.getByText('Así se verá: 0001')).toBeTruthy();
  expect(screen.getByText('Formato de la cotización')).toBeTruthy();
  expect(screen.getByLabelText('Imagen')).toBeChecked();
});

it('un agente lo ve deshabilitado', () => {
  auth.canEditSettings = false;
  renderEs(<QuoteSettingsPanel />);
  expect(screen.getByLabelText('Prefijo')).toBeDisabled();
  expect(screen.getByLabelText('Cantidad de la vigencia')).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();
  expect(
    screen.getByText('Solo un administrador puede cambiar estos ajustes.')
  ).toBeTruthy();
});

it('marcar el impuesto exige nombre y tasa', () => {
  renderEs(<QuoteSettingsPanel />);
  expect(screen.queryByLabelText('Nombre del impuesto')).toBeNull();
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: 'Mostrar el impuesto incluido en el total',
    })
  );
  const label = screen.getByLabelText('Nombre del impuesto');
  const rate = screen.getByLabelText('Tasa (%)');
  expect(label).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();
  fireEvent.change(label, { target: { value: 'IGV' } });
  fireEvent.change(rate, { target: { value: '18' } });
  expect(label).toHaveAttribute('aria-invalid', 'false');
  expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled();
});

it('guardar llama a PUT con todos los campos', async () => {
  renderEs(<QuoteSettingsPanel />);
  fireEvent.change(screen.getByLabelText('Prefijo'), {
    target: { value: 'A' },
  });
  fireEvent.change(
    screen.getByLabelText('Descuento máximo para los demás (%)'),
    {
      target: { value: '12,5' },
    }
  );
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  await waitFor(() => expect(settingsCalls()).toHaveLength(1));
  expect(sent()).toEqual({
    format: 'image',
    validity_unit: 'hours',
    validity_amount: 24,
    number_prefix: 'A',
    business_name: null,
    business_details: null,
    footer_text: null,
    show_logo: true,
    tax_mode: 'hidden',
    tax_label: '',
    tax_rate: 0,
    price_edit_min_role: 'supervisor',
    max_discount_percent: 12.5,
    caption_template: null,
    seller_label: null,
    payment_title: null,
    payment_blocks: [],
    doc_header: 'dark',
    doc_accent: null,
  });
  await waitFor(() =>
    expect(toast.success).toHaveBeenCalledWith('Ajustes guardados')
  );
});

it('la vigencia en horas se guarda con su unidad', async () => {
  hook.settings = {
    ...DEFAULT_QUOTE_SETTINGS,
    validity_unit: 'days',
    validity_amount: 7,
  };
  renderEs(<QuoteSettingsPanel />);
  fireEvent.change(screen.getByLabelText('Unidad de la vigencia'), {
    target: { value: 'hours' },
  });
  fireEvent.change(screen.getByLabelText('Cantidad de la vigencia'), {
    target: { value: '48' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  await waitFor(() => expect(settingsCalls()).toHaveLength(1));
  expect(sent()).toMatchObject({ validity_unit: 'hours', validity_amount: 48 });
});

it('la etiqueta de quien atiende avisa si lleva un emoji', () => {
  renderEs(<QuoteSettingsPanel />);
  const field = screen.getByLabelText('Etiqueta de quien atiende');
  expect(field).toHaveAttribute('placeholder', 'Asesor');
  expect(screen.queryByText(/no puede mostrar algunos caracteres/)).toBeNull();
  fireEvent.change(field, { target: { value: 'Vendedor 🙂' } });
  expect(screen.getByText(/no puede mostrar algunos caracteres/)).toBeTruthy();
  fireEvent.change(field, { target: { value: 'Ejecutivo' } });
  expect(screen.queryByText(/no puede mostrar algunos caracteres/)).toBeNull();
});

it('PUT lleva seller_label, validity_unit y validity_amount', async () => {
  renderEs(<QuoteSettingsPanel />);
  fireEvent.change(screen.getByLabelText('Etiqueta de quien atiende'), {
    target: { value: ' Ejecutivo ' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  await waitFor(() => expect(settingsCalls()).toHaveLength(1));
  expect(sent()).toMatchObject({
    seller_label: 'Ejecutivo',
    validity_unit: 'hours',
    validity_amount: 24,
  });
});

it('un 400 con campo marca el campo y avisa', async () => {
  fetchMock.mockImplementation(async (url: string) =>
    url === '/api/quotes/settings'
      ? Response.json(
          { code: 'settings_invalid', field: 'number_prefix' },
          { status: 400 }
        )
      : Response.json({ next_number: 1 })
  );
  renderEs(<QuoteSettingsPanel />);
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith('Revisa el campo marcado.')
  );
  expect(screen.getByLabelText('Prefijo')).toHaveAttribute(
    'aria-invalid',
    'true'
  );
});

it('se puede elegir PDF y se guarda', async () => {
  renderEs(<QuoteSettingsPanel />);
  fireEvent.click(screen.getByLabelText('PDF'));
  expect(screen.getByLabelText('PDF')).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  await waitFor(() => expect(settingsCalls()).toHaveLength(1));
  expect(sent().format).toBe('pdf');
});

it('el formato queda deshabilitado sin permiso', () => {
  auth.canEditSettings = false;
  renderEs(<QuoteSettingsPanel />);
  expect(screen.getByLabelText('PDF')).toBeDisabled();
});

it('datos de pago y diseño del documento viajan en el PUT', async () => {
  renderEs(<QuoteSettingsPanel />);
  fireEvent.change(screen.getByLabelText('Título de los datos de pago'), {
    target: { value: 'Tienda Ejemplo' },
  });
  fireEvent.change(screen.getByLabelText('Título de la columna 1'), {
    target: { value: 'Banco Uno' },
  });
  fireEvent.change(screen.getByLabelText('Datos de la columna 1'), {
    target: { value: 'Cuenta: 000-111\nCCI: 222-333' },
  });
  fireEvent.click(screen.getByLabelText('Clara'));
  fireEvent.change(screen.getByLabelText('Color del título (#RRGGBB)'), {
    target: { value: '#d4a537' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  await waitFor(() => expect(settingsCalls()).toHaveLength(1));
  expect(sent()).toMatchObject({
    payment_title: 'Tienda Ejemplo',
    payment_blocks: [
      { title: 'Banco Uno', body: 'Cuenta: 000-111\nCCI: 222-333' },
    ],
    doc_header: 'light',
    doc_accent: '#D4A537',
  });
});

it('un color que no es #RRGGBB no deja guardar', () => {
  renderEs(<QuoteSettingsPanel />);
  const color = screen.getByLabelText('Color del título (#RRGGBB)');
  fireEvent.change(color, { target: { value: 'dorado' } });
  expect(color).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();
});

it('el próximo número sale del servidor y solo sube', async () => {
  next.number = 12;
  renderEs(<QuoteSettingsPanel />);
  const field = await screen.findByLabelText('Próximo número');
  await waitFor(() => expect(field).toHaveValue('12'));
  const apply = screen.getByRole('button', { name: 'Aplicar número' });
  fireEvent.change(field, { target: { value: '5' } });
  expect(field).toHaveAttribute('aria-invalid', 'true');
  expect(apply).toBeDisabled();
  fireEvent.change(field, { target: { value: '145' } });
  expect(screen.getByText('La próxima será: 0145')).toBeTruthy();
  fireEvent.click(apply);
  await waitFor(() => expect(callsTo('/api/quotes/numbering')).toHaveLength(1));
  expect(
    JSON.parse(
      String((callsTo('/api/quotes/numbering')[0][1] as RequestInit).body)
    )
  ).toEqual({ next_number: 145 });
  await waitFor(() =>
    expect(toast.success).toHaveBeenCalledWith('Numeración actualizada')
  );
});

it('un agente no cambia la numeración', async () => {
  auth.canEditSettings = false;
  renderEs(<QuoteSettingsPanel />);
  expect(await screen.findByLabelText('Próximo número')).toBeDisabled();
});

it('mi nombre de asesor: por defecto el del perfil y lo guarda cualquiera', async () => {
  auth.canEditSettings = false;
  renderEs(<QuoteSettingsPanel />);
  const field = screen.getByLabelText('Tu nombre como asesor');
  expect(field).toHaveValue('Luisa Perfil');
  expect(field).toBeEnabled();
  fireEvent.change(field, { target: { value: ' Luisa P. ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar mi nombre' }));
  await waitFor(() =>
    expect(callsTo('/api/quotes/seller-name')).toHaveLength(1)
  );
  expect(
    JSON.parse(
      String((callsTo('/api/quotes/seller-name')[0][1] as RequestInit).body)
    )
  ).toEqual({ name: 'Luisa P.' });
  await waitFor(() => expect(seller.reload).toHaveBeenCalled());
});

it('mi nombre de asesor guardado manda sobre el del perfil', () => {
  seller.saved = 'Luisa Guardada';
  renderEs(<QuoteSettingsPanel />);
  expect(screen.getByLabelText('Tu nombre como asesor')).toHaveValue(
    'Luisa Guardada'
  );
});
