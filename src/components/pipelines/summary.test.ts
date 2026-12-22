import { describe, expect, it } from 'vitest';
import type { Deal, PipelineStage } from '@/types';
import {
  computeStageProbability,
  lossReasonStats,
  moveInSummary,
  pipelineStats,
  vendorStats,
  type DealGroup,
} from './summary';

const stages = [0, 1, 2].map((position) => ({
  id: `s${position}`,
  position,
})) as PipelineStage[];
const group = (over: Partial<DealGroup>): DealGroup => ({
  stage_id: 's0',
  assigned_to: 'ana',
  status: 'open',
  currency: 'PEN',
  deals: 1,
  value: 100,
  closed_this_month: 0,
  closed_value_this_month: 0,
  ...over,
});

it('la probabilidad va del 10 % al 90 %, y la última etapa es el 100 %', () => {
  expect(stages.map((stage) => computeStageProbability(stage, stages))).toEqual(
    [0.1, 0.9, 1]
  );
});

describe('cifras de un embudo', () => {
  const groups = [
    group({ deals: 2, value: 100 }),
    group({ stage_id: 's1', currency: 'USD', deals: 3, value: 900 }),
    group({
      stage_id: 's2',
      status: 'won',
      deals: 4,
      value: 300,
      closed_this_month: 3,
      closed_value_this_month: 250,
    }),
    group({
      status: 'lost',
      deals: 5,
      value: 5000,
      closed_this_month: 1,
      assigned_to: null,
    }),
  ];

  it('un total por moneda: nada se suma entre monedas (COV-010)', () => {
    const stats = pipelineStats(groups, stages, 'PEN');
    expect(stats).toMatchObject({
      totalCount: 9,
      openCount: 5,
      wonThisMonth: 3,
      lostThisMonth: 1,
    });
    expect(stats.totals).toEqual([
      { currency: 'PEN', value: 100 },
      { currency: 'USD', value: 900 },
    ]);
    expect(stats.wonValueThisMonth).toEqual([{ currency: 'PEN', value: 250 }]);
    expect(stats.averages).toEqual([
      { currency: 'PEN', value: 400 / 6 },
      { currency: 'USD', value: 300 },
    ]);
    expect(stats.weighted).toEqual([
      { currency: 'PEN', value: 10 },
      { currency: 'USD', value: 810 },
    ]);
  });

  it('por vendedor, con lo de nadie al final', () => {
    const stats = vendorStats(
      [...groups, group({ assigned_to: 'luis', value: 9999 })],
      'PEN'
    );
    expect(
      stats.map(({ id, dealCount, wonCount, conversionRate }) => [
        id,
        dealCount,
        wonCount,
        conversionRate,
      ])
    ).toEqual([
      ['luis', 1, 0, null],
      ['ana', 9, 4, 1],
      [null, 0, 0, 0],
    ]);
  });
});

it('mover una tarjeta lleva su importe de una columna a la otra', () => {
  const deal = {
    id: 'd',
    stage_id: 's0',
    assigned_to: 'ana',
    status: 'open',
    currency: 'pen',
    value: 40,
  } as Deal;
  const moved = moveInSummary([group({ deals: 2, value: 100 })], deal, 's1');
  expect(
    moved.map(({ stage_id, deals, value }) => [stage_id, deals, value])
  ).toEqual([
    ['s0', 1, 60],
    ['s1', 1, 40],
  ]);
});

it('las seis etapas reparten la probabilidad entre las abiertas y excluyen Perdidos', () => {
  const roles = [null, null, 'quoting', null, 'won', 'lost'] as const;
  const stages = roles.map((role, position) => ({
    id: `s${position}`,
    position,
    role,
  })) as PipelineStage[];
  const expected = [0.1, 0.1 + 0.8 / 3, 0.1 + 1.6 / 3, 0.9, 1, 0];
  stages.forEach((stage, index) =>
    expect(computeStageProbability(stage, stages)).toBeCloseTo(expected[index])
  );
});

describe('lossReasonStats', () => {
  const reasons = [{ id: 'p', label: 'Precio', archived_at: null }];

  it('los perdidos se reparten por motivo, con el porcentaje', () => {
    expect(
      lossReasonStats(
        [
          { reason_id: 'p', assigned_to: null, deals: 3, closed_this_month: 1 },
          {
            reason_id: 'p',
            assigned_to: 'ana',
            deals: 1,
            closed_this_month: 1,
          },
          {
            reason_id: null,
            assigned_to: null,
            deals: 4,
            closed_this_month: 0,
          },
        ],
        reasons
      )
    ).toEqual([
      {
        id: 'p',
        label: 'Precio',
        archived: false,
        deals: 4,
        thisMonth: 2,
        share: 0.5,
      },
      {
        id: null,
        label: null,
        archived: false,
        deals: 4,
        thisMonth: 0,
        share: 0.5,
      },
    ]);
  });

  it('un motivo archivado sigue saliendo, marcado', () => {
    const [stat] = lossReasonStats(
      [{ reason_id: 'p', assigned_to: null, deals: 2, closed_this_month: 0 }],
      [{ id: 'p', label: 'Precio', archived_at: '2026-12-01T00:00:00Z' }]
    );
    expect(stat).toMatchObject({ id: 'p', label: 'Precio', archived: true });
  });

  it('un motivo desconocido cuenta como sin motivo', () => {
    expect(
      lossReasonStats(
        [
          { reason_id: 'x', assigned_to: null, deals: 1, closed_this_month: 1 },
          {
            reason_id: null,
            assigned_to: null,
            deals: 1,
            closed_this_month: 0,
          },
        ],
        reasons
      )
    ).toEqual([
      {
        id: null,
        label: null,
        archived: false,
        deals: 2,
        thisMonth: 1,
        share: 1,
      },
    ]);
  });

  it('sin perdidos no hay desglose', () => {
    expect(lossReasonStats([], reasons)).toEqual([]);
  });
});
