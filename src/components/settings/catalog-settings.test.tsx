import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import type { Product } from '@/lib/quotes/types';

const auth = vi.hoisted(() => ({
  canEditSettings: true,
  defaultCurrency: 'PEN',
}));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const csv = vi.hoisted(() => ({ downloadBlob: vi.fn() }));
vi.mock('@/lib/export/csv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/export/csv')>()),
  ...csv,
}));
const products = vi.hoisted(() => ({ list: [] as unknown[], reload: vi.fn() }));
vi.mock('@/hooks/use-products', () => ({
  useProducts: () => ({
    products: products.list,
    loading: false,
    failed: false,
    reload: products.reload,
  }),
}));
const { CatalogSettings } = await import('./catalog-settings');

const product = (
  id: string,
  name: string,
  extra: Partial<Product> = {}
): Product => ({
  id,
  account_id: 'a1',
  name,
  sku: null,
  description: null,
  unit_price: 39.9,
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
beforeEach(() => {
  vi.clearAllMocks();
  auth.canEditSettings = true;
  products.list = [
    product('p1', 'Polo básico M', { sku: 'POL-M', repurchase_days: 90 }),
    product('p2', 'Gorra', { unit_price: 15, unit: 'u' }),
  ];
  fetchMock.mockResolvedValue(Response.json({ product: {} }));
  vi.stubGlobal('fetch', fetchMock);
});

it('un agente ve la lista y no ve los botones de alta ni de importación', () => {
  auth.canEditSettings = false;
  renderEs(<CatalogSettings />);
  expect(screen.getByText('Polo básico M')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Nuevo producto' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Importar CSV' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Exportar CSV' })).toBeTruthy();
  expect(
    screen.getByText('Solo un administrador puede cambiar el catálogo.')
  ).toBeTruthy();
});

it('buscar filtra sin pedir nada al servidor', () => {
  renderEs(<CatalogSettings />);
  fireEvent.change(screen.getByPlaceholderText('Buscar por nombre o código'), {
    target: { value: 'gorra' },
  });
  expect(screen.queryByText('Polo básico M')).toBeNull();
  expect(screen.getByText('Gorra')).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(products.reload).not.toHaveBeenCalled();
});

it('archivar llama a PATCH con is_active: false', async () => {
  renderEs(<CatalogSettings />);
  fireEvent.click(
    screen.getByRole('button', { name: 'Acciones de Polo básico M' })
  );
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Archivar' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  expect(fetchMock.mock.calls[0][0]).toBe('/api/products/p1');
  expect(fetchMock.mock.calls[0][1]?.method).toBe('PATCH');
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
    is_active: false,
  });
  await waitFor(() => expect(products.reload).toHaveBeenCalled());
});

it('exportar descarga un CSV con los encabezados fijos', () => {
  renderEs(<CatalogSettings />);
  fireEvent.click(screen.getByRole('button', { name: 'Exportar CSV' }));
  expect(csv.downloadBlob).toHaveBeenCalledTimes(1);
  const [name, content] = csv.downloadBlob.mock.calls[0];
  expect(name).toBe('catalogo.csv');
  expect(String(content).startsWith('\uFEFF')).toBe(true);
  expect(String(content).split('\n')[0]).toBe(
    '\uFEFF"sku","name","description","price","currency","unit","repurchase_days","active"'
  );
  expect(String(content)).toContain('"Polo básico M"');
  expect(String(content)).toContain('"39.90"');
});

it('pide la foto propia con sesión, sin cargar las que no se ven', () => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://files.test');
  products.list = [
    product('p1', 'Polo', {
      image_url:
        'https://files.test/storage/v1/object/public/chat-media/account-a1/p.png',
    }),
  ];
  const { container } = renderEs(<CatalogSettings />);
  const photo = container.querySelector('img')!;
  expect(photo).toHaveAttribute(
    'src',
    '/api/media/chat-media/account-a1/p.png'
  );
  expect(photo).toHaveAttribute('loading', 'lazy');
  vi.unstubAllEnvs();
});
