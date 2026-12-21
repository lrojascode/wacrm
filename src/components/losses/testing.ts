// Apoyo de las pruebas del informe de pérdidas: un informe sintético con la
// forma de `loss_report` y una respuesta HTTP de ejemplo.
import type { LossDeal } from '@/lib/reports/losses';
import type { LossReport, LossRow } from '@/lib/reports/loss-math';

export const row = (
  key: string,
  lost: number,
  won: number,
  extra: Partial<LossRow> = {}
): LossRow => ({
  key,
  lost,
  won,
  prev_lost: 0,
  prev_won: 0,
  lost_value: [],
  ...extra,
});

export const PIPELINE = '11111111-1111-4111-8111-111111111111';
export const SELLER = '22222222-2222-4222-8222-222222222222';
export const REASON = '33333333-3333-4333-8333-333333333333';
export const STAGE = '44444444-4444-4444-8444-444444444444';

export function makeReport(extra: Partial<LossReport> = {}): LossReport {
  return {
    scope: 'team',
    min_cases: 10,
    time_zone: 'America/Lima',
    from: '2026-12-08',
    to: '2026-12-14',
    previous_from: '2026-12-01',
    previous_to: '2026-12-07',
    current: {
      lost: 42,
      won: 18,
      without_reason: 9,
      timed: 37,
      avg_hours: 51.2,
      median_hours: 20.5,
    },
    previous: {
      lost: 35,
      won: 20,
      without_reason: 12,
      timed: 30,
      avg_hours: 60,
      median_hours: 26,
    },
    lost_value: [{ currency: 'PEN', value: 12500, deals: 21 }],
    previous_lost_value: [{ currency: 'PEN', value: 9800, deals: 17 }],
    rows: {
      reason: [
        row(REASON, 33, 0, { lost_value: [{ currency: 'PEN', value: 8000 }] }),
        row('none', 9, 0),
      ],
      seller: [row(SELLER, 12, 9), row('none', 30, 9)],
      stage: [row(STAGE, 30, 0), row('direct', 12, 0)],
      source: [row('meta_ads', 30, 9), row('organic', 12, 9)],
      response: [row('m5', 10, 8), row('never', 20, 5)],
      slot: [row('0:9', 3, 1), row('2:14', 4, 6)],
    },
    reasons: { [REASON]: { label: 'Precio', archived: false } },
    sellers: { [SELLER]: 'Vendedora Sintética' },
    stages: {
      [STAGE]: {
        name: 'Cotizando',
        pipeline_id: PIPELINE,
        pipeline: 'Ventas',
        position: 1,
      },
    },
    pipelines: [{ id: PIPELINE, name: 'Ventas' }],
    ads: {},
    ...extra,
  };
}

export function makeDeal(n: number, extra: Partial<LossDeal> = {}): LossDeal {
  return {
    deal_id: `deal-${n}`,
    title: `Negocio sintético ${n}`,
    value: 0,
    currency: 'PEN',
    closed_at: '2026-12-10T15:00:00Z',
    reason_key: 'none',
    reason: null,
    reason_note: null,
    seller_key: 'none',
    seller: null,
    pipeline: 'Ventas',
    stage_key: 'unknown',
    stage: null,
    source: 'organic',
    ad_key: null,
    campaign: null,
    ad: null,
    entry_at: null,
    response_key: 'na',
    response_minutes: null,
    hours_to_close: null,
    contact: null,
    conversation_id: null,
    ...extra,
  };
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
