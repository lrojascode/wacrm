import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import type { Product } from '@/lib/quotes/types';

vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ defaultCurrency: 'PEN' }),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const media = vi.hoisted(() => ({
  uploadAccountMedia: vi.fn(),
  deleteAccountMedia: vi.fn(),
}));
vi.mock('@/lib/storage/upload-media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/storage/upload-media')>()),
  ...media,
}));
vi.mock('@/lib/media/shrink-image', () => ({
  shrinkImage: async (file: File) => file,
}));
const { ProductFormDialog } = await import('./product-form-dialog');

const saved: Product = {
  id: 'p1',
  account_id: 'a1',
  name: 'Polo básico M',
  sku: 'POL-M',
  description: null,
  unit_price: 39.9,
  currency: 'PEN',
  unit: '',
  image_url: 'https://x.test/viejo.png',
  is_active: true,
  sort_order: 0,
  repurchase_days: null,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const fetchMock = vi.fn();
const onSaved = vi.fn();
const onOpenChange = vi.fn();
const show = (product: Product | null = null) =>
  renderEs(
    <ProductFormDialog
      product={product}
      open
      onOpenChange={onOpenChange}
      onSaved={onSaved}
    />
  );
const sent = () => JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
const pickPhoto = () =>
  fireEvent.change(screen.getByLabelText('Foto'), {
    target: { files: [new File(['x'], 'foto.png', { type: 'image/png' })] },
  });

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockResolvedValue(
    Response.json({ product: saved }, { status: 201 })
  );
  vi.stubGlobal('fetch', fetchMock);
  media.uploadAccountMedia.mockResolvedValue({
    publicUrl: 'https://x.test/nueva.png',
    path: 'account-a1/nueva.png',
  });
  media.deleteAccountMedia.mockResolvedValue(undefined);
});

it('no envía con el nombre vacío', () => {
  show();
  fireEvent.change(screen.getByLabelText(/Precio/), {
    target: { value: '10' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.getByText('Escribe un nombre.')).toBeTruthy();
});

it('envía el precio como cadena con punto', async () => {
  show();
  fireEvent.change(screen.getByLabelText(/Nombre/), {
    target: { value: 'Polo' },
  });
  fireEvent.change(screen.getByLabelText(/Precio/), {
    target: { value: '39,90' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(fetchMock.mock.calls[0][0]).toBe('/api/products');
  expect(sent()).toMatchObject({
    name: 'Polo',
    unit_price: '39.90',
    currency: 'PEN',
  });
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
});

it('cancelar borra solo la foto subida en este diálogo', async () => {
  show();
  pickPhoto();
  await waitFor(() => expect(media.uploadAccountMedia).toHaveBeenCalled());
  await screen.findByRole('button', { name: 'Quitar foto' });
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
  expect(media.deleteAccountMedia).toHaveBeenCalledWith(
    'chat-media',
    'account-a1/nueva.png'
  );
});

it('no borra la foto que el producto ya tenía al cambiarla', async () => {
  fetchMock.mockResolvedValue(Response.json({ product: saved }));
  show(saved);
  pickPhoto();
  await waitFor(() => expect(media.uploadAccountMedia).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: 'Quitar foto' }));
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(fetchMock.mock.calls[0][0]).toBe('/api/products/p1');
  expect(fetchMock.mock.calls[0][1]?.method).toBe('PATCH');
  expect(media.deleteAccountMedia).not.toHaveBeenCalled();
});

it('un código repetido muestra su error', async () => {
  fetchMock.mockResolvedValue(
    Response.json({ code: 'product_sku_taken' }, { status: 409 })
  );
  show();
  fireEvent.change(screen.getByLabelText(/Nombre/), {
    target: { value: 'Polo' },
  });
  fireEvent.change(screen.getByLabelText(/Precio/), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  expect(
    await screen.findByText('Ya hay un producto con ese código.')
  ).toBeTruthy();
  expect(onSaved).not.toHaveBeenCalled();
});
