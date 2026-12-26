import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import type { CampaignRow } from '@/lib/ads/queries';

const mocks = vi.hoisted(() => ({
  canEditSettings: true,
  client: {},
  load: vi.fn(),
}));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => mocks.client }));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({
    canEditSettings: mocks.canEditSettings,
    defaultCurrency: 'PEN',
  }),
}));
vi.mock('@/lib/ads/queries', () => ({ loadCampaigns: mocks.load }));
vi.mock('@/components/auth/require-workspace-permission', () => ({
  RequireWorkspacePermission: ({ children }: { children: React.ReactNode }) =>
    children,
}));
vi.mock('@/components/campaigns/manual-campaign-dialog', () => ({
  ManualCampaignDialog: () => null,
}));
vi.mock('@/components/campaigns/edit-spend-dialog', () => ({
  EditSpendDialog: () => null,
}));
vi.mock('@/components/campaigns/tracked-links-card', () => ({
  TrackedLinksCard: ({ campaigns }: { campaigns: { name: string }[] }) => (
    <p data-testid="opciones">{campaigns.map((c) => c.name).join(',')}</p>
  ),
}));

const { default: CampaignsPage } = await import('./page');

const row = (
  name: string,
  matchesFilter: boolean,
  effectiveStatus = 'ACTIVE'
): CampaignRow =>
  ({
    id: name,
    name,
    platform: 'meta',
    isManual: false,
    effectiveStatus,
    matchesFilter,
    currency: 'PEN',
    spend: [],
    revenue: [],
    leads: 0,
    costPerLead: null,
    roi: null,
    roiComparable: true,
    messagingStarted: null,
  }) as unknown as CampaignRow;

const answer = (campaigns: CampaignRow[], namePrefixes = ['VENTAS-']) =>
  mocks.load.mockResolvedValue({
    campaigns,
    namePrefixes,
    hasAdAccounts: true,
  });

const mixed = [
  row('VENTAS-uno', true),
  row('VENTAS-pausada', true, 'PAUSED'),
  row('otra', false),
  row('otra-pausada', false, 'PAUSED'),
];

const button = (name: string | RegExp) =>
  screen.queryByRole('button', { name });
const options = () => screen.getByTestId('opciones').textContent;

beforeEach(() => {
  mocks.canEditSettings = true;
  mocks.load.mockReset();
  answer(mixed);
});

describe('filtro por inicio del nombre', () => {
  it('oculta las que no pasan y dice cuántas', async () => {
    renderEs(<CampaignsPage />);
    expect(await screen.findByText('VENTAS-uno')).toBeVisible();
    expect(screen.queryByText('otra')).toBeNull();
    expect(
      screen.getByText('Solo campañas que empiezan con VENTAS- · 2 ocultas')
    ).toBeVisible();
    expect(options()).toBe('VENTAS-uno,VENTAS-pausada');
  });

  it('une varios prefijos', async () => {
    answer(mixed, ['VENTAS-', 'LIMA-']);
    renderEs(<CampaignsPage />);
    expect(
      await screen.findByText(
        'Solo campañas que empiezan con VENTAS- o LIMA- · 2 ocultas'
      )
    ).toBeVisible();
  });

  it('el botón muestra todas y vuelve a filtrar', async () => {
    renderEs(<CampaignsPage />);
    await screen.findByText('VENTAS-uno');
    expect(button('Ver todas')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button('Ver todas')!);
    expect(screen.getByText('otra')).toBeVisible();
    expect(screen.getByText(/Viendo todas las campañas/)).toBeVisible();
    expect(button('Ver pausadas (2)')).toBeVisible();
    expect(options()).toContain('otra');
    expect(button('Aplicar filtro')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Aplicar filtro')!);
    expect(screen.queryByText('otra')).toBeNull();
    expect(button('Ver todas')).toBeVisible();
  });

  it('quien no edita ajustes ve la línea sin botón', async () => {
    mocks.canEditSettings = false;
    renderEs(<CampaignsPage />);
    expect(await screen.findByText(/2 ocultas/)).toBeVisible();
    expect(button('Ver todas')).toBeNull();
  });

  it('solo cuenta las pausadas que pasan', async () => {
    renderEs(<CampaignsPage />);
    await screen.findByText('VENTAS-uno');
    fireEvent.click(button('Ver pausadas (1)')!);
    expect(screen.getByText('VENTAS-pausada')).toBeVisible();
    expect(screen.queryByText('otra-pausada')).toBeNull();
  });

  it('tiene su estado vacío cuando ninguna pasa', async () => {
    answer([row('otra', false), row('otra-pausada', false, 'PAUSED')]);
    renderEs(<CampaignsPage />);
    expect(
      await screen.findByText('Ninguna campaña pasa el filtro')
    ).toBeVisible();
    expect(
      screen.getByText(/empiezan con VENTAS-. Se cambia en Configuración/)
    ).toBeVisible();
    expect(button(/Ver pausadas/)).toBeNull();
    fireEvent.click(button('Ver todas')!);
    expect(screen.getByText('otra')).toBeVisible();
  });

  it('si las que pasan están pausadas, lo dice', async () => {
    answer([row('VENTAS-pausada', true, 'PAUSED'), row('otra', false)]);
    renderEs(<CampaignsPage />);
    expect(await screen.findByText(/están pausadas/)).toBeVisible();
    expect(screen.queryByText('Ninguna campaña pasa el filtro')).toBeNull();
  });

  it('sin campañas no habla del filtro', async () => {
    answer([]);
    renderEs(<CampaignsPage />);
    expect(await screen.findByText('Aún no hay campañas')).toBeVisible();
    expect(screen.queryByText(/empiezan con/)).toBeNull();
  });

  it('sin prefijo todo sigue igual', async () => {
    answer([row('uno', true), row('dos', true)], []);
    renderEs(<CampaignsPage />);
    expect(await screen.findByText('uno')).toBeVisible();
    expect(screen.getByText('dos')).toBeVisible();
    expect(screen.queryByText(/empiezan con/)).toBeNull();
    expect(button('Ver todas')).toBeNull();
  });
});
