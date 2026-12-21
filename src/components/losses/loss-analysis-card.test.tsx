import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import type {
  LossAnalysisRun,
  LossAnalysisStatus,
  LossAnalysisView,
} from '@/lib/reports/loss-analysis';
import {
  summarizeAnalysis,
  type AnalysisItem,
} from '@/lib/reports/loss-objections';
import { json } from './testing';

const mocks = vi.hoisted(() => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: mocks.toast }));
const { LossAnalysisCard } = await import('./loss-analysis-card');

const PERIOD = { from: '2026-12-01', to: '2026-12-07' };
const RUN_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_RUN = '66666666-6666-4666-8666-666666666666';
const ANALYSIS = '/api/reports/losses/analysis';

const STATUS: LossAnalysisStatus = {
  can_manage: true,
  settings: {
    enabled: true,
    weekly_enabled: false,
    sample_size: 60,
    token_budget: 300000,
  },
  ai: 'ready',
  provider: 'openai',
  model: 'm',
  period_too_long: false,
  estimate: { lost: 42, eligible: 30, wanted: 30, sample: 30, tokens: 120000 },
  run: null,
  active_run_id: null,
};

const item = (
  seq: number,
  category: AnalysisItem['category'],
  extra: Partial<AnalysisItem> = {}
): AnalysisItem => ({
  seq,
  deal_id: `deal-${seq}`,
  title: `Negocio sintético ${seq}`,
  category,
  secondary: null,
  label: null,
  quote: `Cita sintética ${seq}`,
  agrees: 'unknown',
  confidence: 'high',
  reason_id: null,
  reason: null,
  conversation_id: `conv-${seq}`,
  ...extra,
});

const makeRun = (extra: Partial<LossAnalysisRun> = {}): LossAnalysisRun => ({
  id: RUN_ID,
  origin: 'manual',
  status: 'done',
  stop_reason: null,
  period_from: PERIOD.from,
  period_to: PERIOD.to,
  pipeline_id: null,
  lost_total: 42,
  eligible_total: 30,
  sample_total: 30,
  tokens_estimated: 120000,
  token_budget: 300000,
  provider: 'openai',
  model: 'm',
  created_at: '2026-12-10T15:00:00Z',
  started_at: '2026-12-10T15:00:01Z',
  finished_at: '2026-12-10T15:05:00Z',
  ...extra,
});

const makeView = (
  run: Partial<LossAnalysisRun> = {},
  items: AnalysisItem[] = [],
  progress: Partial<LossAnalysisView['progress']> = {}
): LossAnalysisView => ({
  run: makeRun(run),
  progress: {
    pending: 0,
    done: items.length,
    failed: 0,
    skipped: 0,
    tokens_used: 5000,
    ...progress,
  },
  summary: summarizeAnalysis(items),
  items,
});

const ITEMS = [
  item(1, 'price'),
  item(2, 'price'),
  item(3, 'price'),
  item(4, 'price'),
  item(5, 'shipping'),
  item(6, 'shipping'),
];

const fetchMock = vi.fn();
const calls = () =>
  fetchMock.mock.calls.map(([url, init]) => ({
    url: String(url),
    method: (init as RequestInit | undefined)?.method ?? 'GET',
    body: (init as RequestInit | undefined)?.body
      ? JSON.parse(String((init as RequestInit).body))
      : undefined,
  }));
const posts = () => calls().filter((call) => call.method === 'POST');

/** Sirve el estado; `other` atiende lo demás (POST, PUT, DELETE, sondeo). */
function serve(
  status: Partial<LossAnalysisStatus>,
  other: (
    call: ReturnType<typeof calls>[number]
  ) => Response | Promise<Response> | undefined = () => undefined
) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const call = {
      url: String(url),
      method: init?.method ?? 'GET',
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    const answer = other(call);
    if (answer) return answer;
    if (call.method === 'GET' && call.url.startsWith(`${ANALYSIS}?`))
      return json({ ...STATUS, ...status });
    return json({ code: 'invalid_request' }, 400);
  });
}

const show = (pipelineId: string | null = null) =>
  renderEs(
    <LossAnalysisCard period={PERIOD} pipelineId={pipelineId} currency="PEN" />
  );

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  mocks.toast.error.mockReset();
  mocks.toast.info.mockReset();
  mocks.toast.success.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

const runButton = () =>
  screen.findByRole('button', { name: 'Analizar con IA' });

it('apagado, un administrador puede activarlo', async () => {
  const settings = { ...STATUS.settings, enabled: false };
  serve({ settings, estimate: null }, (call) =>
    call.method === 'PUT' ? json({ ...settings, enabled: true }) : undefined
  );
  show();
  await screen.findByText('El análisis con IA está apagado');
  expect(
    screen.getByText(/Se envían a tu proveedor de IA solo los mensajes/)
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Activar' }));
  await waitFor(() =>
    expect(calls().find((call) => call.method === 'PUT')).toMatchObject({
      url: `${ANALYSIS}/settings`,
      body: { ...settings, enabled: true },
    })
  );
});

it('apagado, quien no administra solo lo lee', async () => {
  serve({
    can_manage: false,
    settings: { ...STATUS.settings, enabled: false },
    estimate: null,
  });
  show();
  await screen.findByText('Un administrador puede activarlo aquí.');
  expect(screen.queryByRole('button', { name: 'Activar' })).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it('sin clave lo explica y enlaza', async () => {
  serve({ ai: 'missing_key', estimate: null });
  show();
  await screen.findByText(
    'Falta la clave de IA. El propietario la configura en Agentes de IA.'
  );
  expect(
    screen
      .getByRole('link', { name: 'Ir a Agentes de IA' })
      .getAttribute('href')
  ).toBe('/agents');
  expect(
    screen.getByText(
      'Las cifras de arriba no dependen de la IA y siguen siendo válidas.'
    )
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Analizar con IA' })).toBeNull();
});

it('la clave ilegible y la IA apagada tienen su texto', async () => {
  serve({ ai: 'key_unreadable', estimate: null });
  const first = show();
  await screen.findByText(
    'La clave de IA guardada no se puede leer. Vuelve a escribirla en Agentes de IA.'
  );
  first.unmount();
  serve({ ai: 'inactive', estimate: null });
  show();
  await screen.findByText(
    'La IA está desactivada en Agentes de IA. Actívala para analizar.'
  );
});

it('antes de ejecutar enseña cuánto leerá y cuánto gastará', async () => {
  serve({});
  show();
  await screen.findByText(
    /^Se leerán 30 chats de 42 perdidos\. Consumo estimado: unos 120[.,\s\u00a0\u202f]?000 tokens de tu cuenta de openai \(tope: 300[.,\s\u00a0\u202f]?000\)\.$/
  );
  expect(await runButton()).toBeTruthy();
});

it('el tope que recorta la muestra se avisa', async () => {
  serve({
    estimate: { lost: 42, eligible: 30, wanted: 30, sample: 12, tokens: 50000 },
  });
  show();
  await screen.findByText(
    'El tope de tokens deja fuera 18 chats de la muestra.'
  );
});

it('un periodo largo no se analiza', async () => {
  serve({ period_too_long: true, estimate: null });
  show();
  await screen.findByText(/Elige un periodo de hasta 92 días/);
  expect(screen.queryByRole('button', { name: 'Analizar con IA' })).toBeNull();
});

it('sin chats que leer', async () => {
  serve({
    estimate: { lost: 5, eligible: 0, wanted: 0, sample: 0, tokens: 0 },
  });
  show();
  await screen.findByText(
    /En este periodo no hay chats perdidos con conversación suficiente/
  );
  expect(screen.queryByRole('button', { name: 'Analizar con IA' })).toBeNull();
});

it('quien no administra no ve el botón', async () => {
  serve({ can_manage: false });
  show();
  await screen.findByText(/^Se leerán 30 chats de 42 perdidos/);
  expect(screen.queryByRole('button', { name: 'Analizar con IA' })).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Ajustes del análisis con IA' })
  ).toBeNull();
});

it('lanzar envía el periodo y una petición con forma de UUID', async () => {
  serve({}, (call) =>
    call.method === 'POST'
      ? json(makeView({ status: 'running', finished_at: null }), 201)
      : undefined
  );
  show();
  fireEvent.click(await runButton());
  await waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0].url).toBe(ANALYSIS);
  expect(posts()[0].body).toEqual({
    request_id: expect.stringMatching(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    ),
    from: PERIOD.from,
    to: PERIOD.to,
    pipeline_id: null,
  });
});

it('un doble clic lanza una vez', async () => {
  serve({}, (call) =>
    call.method === 'POST' ? new Promise<Response>(() => {}) : undefined
  );
  show();
  const button = await runButton();
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(posts()).toHaveLength(1));
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(posts()).toHaveLength(1);
});

it('reintentar tras un fallo usa la misma petición', async () => {
  serve({}, (call) =>
    call.method === 'POST' ? json({ code: 'x' }, 500) : undefined
  );
  show();
  fireEvent.click(await runButton());
  await waitFor(() =>
    expect(mocks.toast.error).toHaveBeenCalledWith(
      'No se pudo iniciar el análisis. Inténtalo de nuevo.'
    )
  );
  await waitFor(() =>
    expect(
      (
        screen.getByRole('button', {
          name: 'Analizar con IA',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(false)
  );
  fireEvent.click(screen.getByRole('button', { name: 'Analizar con IA' }));
  await waitFor(() => expect(posts()).toHaveLength(2));
  expect(posts()[1].body.request_id).toBe(posts()[0].body.request_id);
});

it('mientras corre enseña el progreso y se actualiza', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const running = makeView({ status: 'running', finished_at: null }, [], {
    done: 10,
    failed: 1,
    skipped: 0,
    pending: 19,
  });
  const advanced = makeView({ status: 'running', finished_at: null }, [], {
    done: 13,
    failed: 1,
    skipped: 0,
    pending: 16,
  });
  serve({ run: running, active_run_id: RUN_ID }, (call) =>
    call.url === `${ANALYSIS}/${RUN_ID}` ? json(advanced) : undefined
  );
  show();
  const bar = await screen.findByRole('progressbar');
  expect(bar.getAttribute('aria-valuenow')).toBe('11');
  expect(bar.getAttribute('aria-valuemax')).toBe('30');
  expect(screen.getByText('Leyendo chats: 11 de 30')).toBeTruthy();

  await vi.advanceTimersByTimeAsync(3100);
  await waitFor(() =>
    expect(calls().map((call) => call.url)).toContain(`${ANALYSIS}/${RUN_ID}`)
  );
  await screen.findByText('Leyendo chats: 14 de 30');
});

it('detener', async () => {
  const running = makeView({ status: 'running', finished_at: null });
  serve({ run: running, active_run_id: RUN_ID }, (call) =>
    call.method === 'DELETE'
      ? json(makeView({ status: 'stopped', stop_reason: 'requested' }))
      : undefined
  );
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Detener' }));
  await waitFor(() =>
    expect(calls().find((call) => call.method === 'DELETE')?.url).toBe(
      `${ANALYSIS}/${RUN_ID}`
    )
  );
});

it('el resultado: objeciones, chats y citas', async () => {
  serve({
    run: makeView({}, [
      item(1, 'price', { quote: 'Está muy caro' }),
      item(2, 'shipping', {
        quote: 'El envío tarda',
        conversation_id: 'conv-9',
      }),
    ]),
  });
  show();
  await screen.findByRole('button', { name: /Precio/ });
  expect(screen.getByRole('button', { name: /Envío/ })).toBeTruthy();
  expect(screen.getByText(/«Está muy caro»|Está muy caro/)).toBeTruthy();
  const links = screen.getAllByRole('link', {
    name: 'Abrir el chat de esta cita',
  });
  expect(links.map((link) => link.getAttribute('href'))).toContain(
    '/inbox/conv-9'
  );
  expect(screen.getByText(/Está muy caro/).closest('blockquote')).toBeTruthy();
});

it('una objeción abre sus chats', async () => {
  serve({ run: makeView({}, ITEMS) });
  show();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Ver 4 chats: Precio' })
  );
  await screen.findByText('Negocio sintético 1');
  expect(screen.getByText('Negocio sintético 4')).toBeTruthy();
  expect(screen.queryByText('Negocio sintético 5')).toBeNull();
});

it('dice en cuántos chats el motivo marcado no coincide', async () => {
  const base = makeView({}, ITEMS);
  serve({
    run: {
      ...base,
      summary: {
        ...base.summary,
        compared: 20,
        disagree: 6,
        mismatches: [
          {
            reason_id: 'r1',
            reason: 'Sin interés',
            category: 'price',
            chats: 4,
          },
        ],
      },
    },
  });
  show();
  await screen.findByText(
    'En 6 de 20 chats con motivo marcado, el chat muestra otra objeción.'
  );
  expect(screen.getByRole('columnheader', { name: 'Marcado' })).toBeTruthy();
  expect(screen.getByRole('columnheader', { name: 'Detectado' })).toBeTruthy();
  expect(screen.getByText('Sin interés')).toBeTruthy();
});

it('el tope alcanzado se avisa junto al resultado', async () => {
  const items = Array.from({ length: 12 }, (_, n) => item(n + 1, 'price'));
  serve({
    run: makeView({ status: 'done', stop_reason: 'budget' }, items),
  });
  show();
  await screen.findByText(
    'Se alcanzó el tope de tokens: se leyeron 12 de 30 chats.'
  );
});

it('los chats que no se pudieron leer se cuentan', async () => {
  serve({ run: makeView({}, ITEMS, { failed: 2 }) });
  show();
  await screen.findByText('2 chats no se pudieron leer.');
});

it.each([
  [
    'invalid_key',
    'El proveedor de IA rechazó la clave. Revísala en Agentes de IA.',
  ],
  [
    'provider_unavailable',
    'El proveedor de IA no respondió. Inténtalo más tarde.',
  ],
  ['interrupted', 'El análisis se interrumpió. Vuelve a lanzarlo.'],
  ['no_results', 'No se pudo leer ningún chat. Inténtalo de nuevo.'],
  ['codigo_desconocido', 'El análisis falló. Inténtalo de nuevo.'],
])('cada fallo tiene su texto y deja reintentar: %s', async (code, text) => {
  serve({ run: makeView({ status: 'failed', stop_reason: code }) });
  show();
  await screen.findByText(text);
  expect(
    screen.getByText(
      'Las cifras de arriba no dependen de la IA y siguen siendo válidas.'
    )
  ).toBeTruthy();
  expect(
    screen.getByRole('button', { name: 'Volver a analizar' })
  ).toBeTruthy();
});

it('con otro análisis en marcha no se lanza', async () => {
  serve({ active_run_id: OTHER_RUN });
  show();
  const button = (await runButton()) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(
    screen.getByText('Ya hay un análisis en marcha. Espera a que termine.')
  ).toBeTruthy();
});

it('demasiados análisis hoy', async () => {
  serve({}, (call) =>
    call.method === 'POST' ? json({ code: 'too_many_runs' }, 429) : undefined
  );
  show();
  fireEvent.click(await runButton());
  await waitFor(() =>
    expect(mocks.toast.error).toHaveBeenCalledWith(
      'Ya se hicieron demasiados análisis hoy. Inténtalo mañana.'
    )
  );
});

it('los ajustes: el semanal depende del interruptor', async () => {
  const settings = { ...STATUS.settings, weekly_enabled: true };
  serve({ settings }, (call) =>
    call.method === 'PUT' ? json(call.body) : undefined
  );
  show();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Ajustes del análisis con IA' })
  );
  const dialog = await screen.findByRole('dialog');
  const enabled = within(dialog).getByRole('switch', {
    name: 'Permitir el análisis con IA',
  });
  const weekly = within(dialog).getByRole('switch', {
    name: 'Analizar cada semana',
  });
  expect(weekly.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(enabled);
  await waitFor(() =>
    expect(weekly.getAttribute('aria-disabled')).toBe('true')
  );
  expect(weekly.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));
  await waitFor(() =>
    expect(calls().find((call) => call.method === 'PUT')).toMatchObject({
      url: `${ANALYSIS}/settings`,
      body: {
        enabled: false,
        weekly_enabled: false,
        sample_size: 60,
        token_budget: 300000,
      },
    })
  );
  await waitFor(() =>
    expect(mocks.toast.success).toHaveBeenCalledWith('Ajustes guardados')
  );
});

it('si no se puede leer el estado, lo dice', async () => {
  fetchMock.mockResolvedValueOnce(json({ code: 'x' }, 500));
  fetchMock.mockResolvedValue(json(STATUS));
  show();
  await screen.findByText('No se pudo cargar el análisis con IA.');
  expect(
    screen.getByText(
      'Las cifras de arriba no dependen de la IA y siguen siendo válidas.'
    )
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  await screen.findByText(/^Se leerán 30 chats/);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('el pie dice de cuándo es y cuánto gastó', async () => {
  const items = Array.from({ length: 12 }, (_, n) => item(n + 1, 'price'));
  serve({ run: makeView({}, items) });
  const first = show();
  await screen.findByText(
    /Análisis del .+: 12 chats leídos de 42 perdidos · .+ tokens · m/
  );
  expect(screen.queryByText('Análisis semanal automático.')).toBeNull();
  first.unmount();

  serve({ run: makeView({ origin: 'weekly' }, items) });
  show();
  await screen.findByText(/Análisis semanal automático\./);
});
