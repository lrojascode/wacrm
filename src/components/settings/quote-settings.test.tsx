import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import { DEFAULT_QUOTE_SETTINGS, type QuoteSettings } from '@/lib/quotes/types';

const auth = vi.hoisted(() => ({ canEditSettings: true }));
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
const { QuoteSettingsPanel } = await import('./quote-settings');

const fetchMock = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  auth.canEditSettings = true;
  hook.settings = DEFAULT_QUOTE_SETTINGS;
  fetchMock.mockResolvedValue(Response.json({ settings: {} }));
  vi.stubGlobal('fetch', fetchMock);
});

const sent = () =>
  JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);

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
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  expect(fetchMock.mock.calls[0][0]).toBe('/api/quotes/settings');
  expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('PUT');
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
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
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
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  expect(sent()).toMatchObject({
    seller_label: 'Ejecutivo',
    validity_unit: 'hours',
    validity_amount: 24,
  });
});

it('un 400 con campo marca el campo y avisa', async () => {
  fetchMock.mockResolvedValue(
    Response.json(
      { code: 'settings_invalid', field: 'number_prefix' },
      { status: 400 }
    )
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
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  expect(sent().format).toBe('pdf');
});

it('el formato queda deshabilitado sin permiso', () => {
  auth.canEditSettings = false;
  renderEs(<QuoteSettingsPanel />);
  expect(screen.getByLabelText('PDF')).toBeDisabled();
});
