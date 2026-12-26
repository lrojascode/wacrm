import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';

const mocks = vi.hoisted(() => ({
  isOwner: true,
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock('sonner', () => ({
  toast: { success: mocks.success, error: mocks.error },
}));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ isOwner: mocks.isOwner }),
}));

const { AdsSettings } = await import('./ads-settings');

const account = (
  id: string,
  name: string,
  prefix: string | null = null,
  platform = 'meta'
) => ({
  id,
  platform,
  external_id: `act_${id}`,
  name,
  currency: 'PEN',
  timezone: null,
  status: 'connected',
  last_error: null,
  last_synced_at: null,
  campaign_name_prefix: prefix,
});

let accounts: ReturnType<typeof account>[];
let failing = false;
const patches: { url: string; body: unknown }[] = [];

beforeEach(() => {
  mocks.isOwner = true;
  mocks.success.mockReset();
  mocks.error.mockReset();
  failing = false;
  patches.length = 0;
  accounts = [account('1', 'Norte'), account('2', 'Sur', 'VENTAS-')];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method !== 'PATCH') {
        return Response.json({ adAccounts: accounts });
      }
      const body = JSON.parse(String(init.body));
      patches.push({ url, body });
      if (failing) return Response.json({}, { status: 500 });
      const id = url.split('/').at(-1);
      const found = accounts.find((a) => a.id === id)!;
      return Response.json({
        adAccount: {
          ...found,
          campaign_name_prefix: body.campaignNamePrefix?.trim() || null,
        },
      });
    })
  );
});

const field = (name: string) =>
  screen.getByRole('textbox', {
    name: `Mostrar solo campañas que empiecen con (${name})`,
  });
const save = (name: string) =>
  screen.getByRole('button', { name: `Guardar el filtro de ${name}` });
const type = (name: string, value: string) =>
  fireEvent.change(field(name), { target: { value } });

async function ready() {
  renderEs(<AdsSettings />);
  await screen.findByText('Norte');
}

it('guarda el prefijo sin tocar lo escrito en otra cuenta', async () => {
  await ready();
  expect(field('Norte')).toHaveAttribute('maxlength', '60');
  expect(field('Sur')).toHaveValue('VENTAS-');
  expect(save('Norte')).toBeDisabled();
  type('Sur', 'VENTAS-SUR-');
  type('Norte', 'VENTAS- ');
  fireEvent.click(save('Norte'));
  await waitFor(() => expect(field('Norte')).toHaveValue('VENTAS-'));
  expect(patches).toEqual([
    {
      url: '/api/ads/accounts/1',
      body: { campaignNamePrefix: 'VENTAS- ' },
    },
  ]);
  expect(mocks.success).toHaveBeenCalledWith('Filtro guardado');
  expect(field('Sur')).toHaveValue('VENTAS-SUR-');
  expect(save('Norte')).toBeDisabled();
});

it('borra el prefijo al guardar el campo vacío con Enter', async () => {
  await ready();
  type('Sur', '');
  fireEvent.submit(field('Sur').closest('form')!);
  await waitFor(() => expect(mocks.success).toHaveBeenCalled());
  expect(patches[0].body).toEqual({ campaignNamePrefix: null });
  expect(field('Sur')).toHaveValue('');
  expect(save('Sur')).toBeDisabled();
});

it('si falla avisa y conserva lo escrito', async () => {
  failing = true;
  await ready();
  type('Norte', 'VENTAS-');
  fireEvent.click(save('Norte'));
  await waitFor(() =>
    expect(mocks.error).toHaveBeenCalledWith('No se pudo guardar el filtro')
  );
  expect(field('Norte')).toHaveValue('VENTAS-');
  expect(save('Norte')).toBeEnabled();
});

it('quien no es propietario solo ve el prefijo', async () => {
  mocks.isOwner = false;
  await ready();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(
    screen.getAllByText(
      'Solo se muestran las campañas que empiezan con VENTAS-'
    )
  ).toHaveLength(1);
});

it('una cuenta que no es de Meta no tiene campo', async () => {
  accounts = [account('1', 'Norte', null, 'google')];
  await ready();
  expect(screen.queryByRole('textbox', { name: /Mostrar solo/ })).toBeNull();
});
