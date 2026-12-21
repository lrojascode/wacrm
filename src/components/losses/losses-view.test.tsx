import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import { dayKey } from '@/lib/i18n/time-zone';
import { addDays } from '@/lib/reports/loss-period';
import type { LossReport } from '@/lib/reports/loss-math';
import { json, makeReport, PIPELINE, row } from './testing';

const mocks = vi.hoisted(() => ({
  search: '',
  replace: vi.fn(),
  download: vi.fn(),
  toast: { error: vi.fn(), info: vi.fn() },
  can: vi.fn<(permission: string) => boolean>(() => true),
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mocks.search),
  useRouter: () => ({ replace: mocks.replace }),
  usePathname: () => '/pipelines/losses',
}));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ defaultCurrency: 'PEN' }),
}));
vi.mock('@/hooks/use-workspace-permissions', () => ({
  useWorkspacePermissions: () => ({ can: mocks.can }),
}));
vi.mock('@/lib/export/csv', () => ({ downloadBlob: mocks.download }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
const { LossesView } = await import('./losses-view');

const fetchMock = vi.fn();
const analysis: string[] = [];
const urls = () => fetchMock.mock.calls.map(([url]) => String(url));
const none = {
  lost: 0,
  won: 0,
  without_reason: 0,
  timed: 0,
  avg_hours: null,
  median_hours: null,
};

beforeEach(() => {
  mocks.search = '';
  mocks.replace.mockReset();
  mocks.download.mockReset();
  fetchMock.mockReset();
  mocks.can.mockImplementation(() => true);
  analysis.length = 0;
  // La tarjeta de IA pide su propio estado: se anota aparte y falla, para que
  // las demás pruebas cuenten solo las peticiones del informe.
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (!String(url).startsWith('/api/reports/losses/analysis'))
      return fetchMock(url, init);
    analysis.push(String(url));
    return Promise.resolve(json({ error: 'x', code: 'x' }, 500));
  });
});

const answer = (report: LossReport) =>
  fetchMock.mockResolvedValue(json(report));
const show = () => renderEs(<LossesView />);

it('tiene su título principal', async () => {
  answer(makeReport());
  show();
  expect(
    screen.getByRole('heading', { level: 1, name: 'Informe de pérdidas' })
  ).toBeTruthy();
  await screen.findByRole('heading', { level: 2, name: 'Por motivo' });
});

it('mientras carga no enseña cifras', () => {
  fetchMock.mockReturnValue(new Promise(() => {}));
  show();
  expect(screen.getByTestId('losses-skeleton')).toBeTruthy();
  expect(screen.queryByText('42')).toBeNull();
  expect(screen.queryByRole('table')).toBeNull();
});

it('si falla lo dice y reintenta', async () => {
  fetchMock
    .mockResolvedValueOnce(json({ error: 'x', code: 'x' }, 500))
    .mockResolvedValue(json(makeReport()));
  show();
  await screen.findByText('No se pudo cargar el informe.');
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  await screen.findByRole('heading', { level: 2, name: 'Por motivo' });
  expect(urls()).toHaveLength(2);
});

it('un informe demasiado lento pide acortar el periodo', async () => {
  fetchMock.mockResolvedValue(json({ error: 'x', code: 'timeout' }, 504));
  show();
  await screen.findByText(/El informe tardó demasiado/);
});

it('sin cerrados, estado vacío', async () => {
  answer(
    makeReport({ current: none, previous: none, rows: {}, lost_value: [] })
  );
  show();
  await screen.findByText('No se cerró ningún negocio en este periodo');
  expect(screen.queryByRole('table')).toBeNull();
});

it('sin pérdidas pero con ventas', async () => {
  answer(
    makeReport({ current: { ...none, won: 5 }, rows: {}, lost_value: [] })
  );
  show();
  await screen.findByText('Ninguna pérdida en este periodo');
  expect(
    screen.getByText('Se ganaron 5 negocios y no se perdió ninguno.')
  ).toBeTruthy();
  expect(screen.queryByRole('table')).toBeNull();
});

it('el equipo ve el desglose por vendedor', async () => {
  answer(makeReport());
  show();
  await screen.findByRole('heading', { level: 2, name: 'Por vendedor' });
  expect(screen.getByRole('combobox', { name: 'Vendedor' })).toBeTruthy();
});

it('una vendedora no ve el desglose por vendedor', async () => {
  const report = makeReport({ scope: 'own' });
  delete report.rows.seller;
  answer(report);
  show();
  await screen.findByRole('heading', { level: 2, name: 'Por motivo' });
  expect(screen.queryByRole('heading', { name: 'Por vendedor' })).toBeNull();
  expect(screen.queryByRole('combobox', { name: 'Vendedor' })).toBeNull();
  expect(
    screen.getByText('Ves solo los negocios asignados a ti.')
  ).toBeTruthy();
});

it('cambiar el periodo cambia la dirección', async () => {
  answer(makeReport());
  show();
  await screen.findByRole('heading', { level: 2, name: 'Por motivo' });
  fireEvent.click(screen.getByRole('button', { name: 'Últimos 7 días' }));
  const today = dayKey(new Date());
  expect(mocks.replace).toHaveBeenCalledWith(
    `/pipelines/losses?from=${addDays(today, -6)}&to=${today}`,
    { scroll: false }
  );
});

it('el enlace con fechas abre ese periodo', async () => {
  mocks.search = 'from=2026-12-01&to=2026-12-07';
  answer(makeReport());
  show();
  await waitFor(() =>
    expect(urls()).toContain(
      '/api/reports/losses?from=2026-12-01&to=2026-12-07'
    )
  );
});

it('un embudo que ya no existe se quita del enlace', async () => {
  mocks.search = `from=2026-12-01&to=2026-12-07&pipeline=${PIPELINE}`;
  fetchMock.mockResolvedValue(
    json({ error: 'x', code: 'pipeline_not_found' }, 404)
  );
  show();
  await waitFor(() => expect(mocks.replace).toHaveBeenCalled());
  expect(mocks.replace).toHaveBeenCalledWith(
    '/pipelines/losses?from=2026-12-01&to=2026-12-07',
    {
      scroll: false,
    }
  );
});

it('exportar descarga el CSV', async () => {
  mocks.search = 'from=2026-12-01&to=2026-12-07';
  fetchMock.mockImplementation(async (url: string) =>
    url.startsWith('/api/reports/losses/export')
      ? new Response('a,b\n', { status: 200 })
      : json(makeReport())
  );
  show();
  await screen.findByRole('heading', { level: 2, name: 'Por motivo' });
  fireEvent.click(screen.getByRole('button', { name: 'Exportar CSV' }));
  await waitFor(() => expect(mocks.download).toHaveBeenCalled());
  expect(urls()).toContain(
    '/api/reports/losses/export?from=2026-12-01&to=2026-12-07'
  );
  expect(mocks.download.mock.calls[0][0]).toBe(
    'perdidas-2026-12-01_2026-12-07.csv'
  );
});

it('la sección de anuncios solo sale si hay anuncios', async () => {
  answer(makeReport());
  const first = show();
  await screen.findByRole('heading', { level: 2, name: 'Por motivo' });
  expect(screen.queryByRole('heading', { name: 'Por anuncio' })).toBeNull();
  first.unmount();

  const report = makeReport({
    rows: { ...makeReport().rows, ad: [row('c1|a1', 12, 3)] },
    ads: {
      'c1|a1': { campaign: 'Campaña sintética', ad: 'Anuncio sintético' },
    },
  });
  answer(report);
  show();
  await screen.findByRole('heading', { level: 2, name: 'Por anuncio' });
  expect(
    screen.getByText('Campaña sintética · Anuncio sintético')
  ).toBeTruthy();
});

it('el equipo con permiso de conversaciones ve la tarjeta de IA', async () => {
  answer(makeReport());
  show();
  await screen.findByRole('heading', {
    level: 2,
    name: /Objeciones según los chats/,
  });
  await waitFor(() => expect(analysis.length).toBeGreaterThan(0));
});

it('una vendedora no ve la tarjeta de IA', async () => {
  answer(makeReport({ scope: 'own' }));
  show();
  await screen.findByRole('heading', { level: 2, name: 'Por motivo' });
  expect(screen.queryByText(/Objeciones según los chats/)).toBeNull();
  expect(analysis).toHaveLength(0);
});

it('sin permiso de conversaciones no se pinta la tarjeta de IA', async () => {
  mocks.can.mockImplementation(
    (permission: string) => permission !== 'conversations.read'
  );
  answer(makeReport());
  show();
  await screen.findByRole('heading', { level: 2, name: 'Por motivo' });
  expect(screen.queryByText(/Objeciones según los chats/)).toBeNull();
  expect(analysis).toHaveLength(0);
});
