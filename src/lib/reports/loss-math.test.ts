import { describe, expect, it } from 'vitest';

import {
  byLost,
  byRate,
  changeBetween,
  duration,
  foldSlots,
  lossRate,
  pointsBetween,
  rateRows,
  slotCells,
  type LossRow,
} from './loss-math';

const row = (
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

describe('cifras del informe de pérdidas', () => {
  it('sin cerrados no hay tasa', () => {
    expect(lossRate(0, 0)).toBeNull();
    expect(lossRate(3, 1)).toBe(0.75);
    expect(lossRate(0, 5)).toBe(0);
  });

  it('con menos de diez cerrados no hay tasa', () => {
    const [few] = rateRows([row('a', 4, 5, { prev_lost: 4, prev_won: 5 })], 4);
    expect(few.enough).toBe(false);
    expect(few.rate).toBeNull();
    expect(few.prevRate).toBeNull();
    const [enough] = rateRows(
      [row('a', 4, 6, { prev_lost: 3, prev_won: 7 })],
      4
    );
    expect(enough.enough).toBe(true);
    expect(enough.rate).toBe(0.4);
    expect(enough.prevRate).toBe(0.3);
  });

  it('la parte de las pérdidas', () => {
    expect(rateRows([row('a', 3, 0)], 12)[0].share).toBe(0.25);
    expect(rateRows([row('a', 3, 0)], 0)[0].share).toBe(0);
  });

  it('las muestras pequeñas no se ordenan con las demás', () => {
    const rows = rateRows(
      [row('A', 1, 0), row('B', 6, 6), row('C', 9, 3), row('D', 5, 0)],
      21
    );
    expect(byRate(rows).map((r) => r.key)).toEqual(['C', 'B', 'D', 'A']);
    const withNone = rateRows(
      [row('B', 6, 6), row('none', 11, 0), row('C', 9, 3)],
      26
    );
    expect(byRate(withNone).map((r) => r.key)).toEqual(['C', 'B', 'none']);
  });

  it('por perdidos, y sin motivo al final', () => {
    const rows = rateRows(
      [row('none', 10, 0), row('x', 3, 0), row('y', 7, 0)],
      20
    );
    expect(byLost(rows).map((r) => r.key)).toEqual(['y', 'x', 'none']);
  });

  it('una fila que solo tuvo ganados antes no aparece', () => {
    expect(rateRows([row('a', 0, 0, { prev_won: 4 })], 0)).toEqual([]);
    expect(rateRows([row('a', 0, 0, { prev_lost: 2 })], 0)).toHaveLength(1);
    expect(rateRows(undefined, 0)).toEqual([]);
  });

  it('puntos entre dos tasas', () => {
    expect(pointsBetween(0.42, 0.385)).toBe(3.5);
    expect(pointsBetween(null, 0.3)).toBeNull();
    expect(pointsBetween(0.3, null)).toBeNull();
    expect(changeBetween(12, 10)).toBeCloseTo(0.2);
    expect(changeBetween(12, 0)).toBeNull();
  });

  it('el mapa de día y franja', () => {
    const cells = slotCells([
      row('0:9', 2, 0),
      row('0:10', 1, 1),
      row('6:23', 4, 0),
      row('x:y', 9, 9),
    ]);
    expect(cells).toHaveLength(56);
    expect(cells.find((c) => c.weekday === 0 && c.band === 3)).toMatchObject({
      lost: 3,
      won: 1,
    });
    expect(cells.find((c) => c.weekday === 6 && c.band === 7)).toMatchObject({
      lost: 4,
    });
    expect(cells.reduce((sum, c) => sum + c.lost, 0)).toBe(7);
  });

  it('por día y por franja', () => {
    const rows = [
      row('0:9', 2, 0, { lost_value: [{ currency: 'PEN', value: 10 }] }),
      row('0:10', 1, 1, {
        lost_value: [
          { currency: 'PEN', value: 5 },
          { currency: 'USD', value: 7 },
        ],
      }),
    ];
    const days = foldSlots(rows, 'weekday');
    expect(days.map((r) => r.key)).toEqual(['0', '1', '2', '3', '4', '5', '6']);
    expect(foldSlots(rows, 'band')).toHaveLength(8);
    const sunday = days[0];
    expect(sunday.lost).toBe(3);
    expect(sunday.lost_value).toEqual(
      expect.arrayContaining([
        { currency: 'PEN', value: 15 },
        { currency: 'USD', value: 7 },
      ])
    );
    expect(sunday.lost_value).toHaveLength(2);
  });

  it('duraciones', () => {
    expect(duration(0.5)).toEqual({ unit: 'minutes', value: 30 });
    expect(duration(0.001)).toEqual({ unit: 'minutes', value: 1 });
    expect(duration(20.54)).toEqual({ unit: 'hours', value: 20.5 });
    expect(duration(72)).toEqual({ unit: 'days', value: 3 });
  });
});
