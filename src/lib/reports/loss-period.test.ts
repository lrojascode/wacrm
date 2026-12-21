import { describe, expect, it } from 'vitest';

import {
  addDays,
  countDays,
  isDay,
  matchPreset,
  presetPeriod,
  previousPeriod,
  readPeriod,
} from './loss-period';

describe('periodo del informe de pérdidas', () => {
  it('un día vale si existe', () => {
    expect(isDay('2026-02-28')).toBe(true);
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('26-2-1')).toBe(false);
    expect(isDay(null)).toBe(false);
    expect(isDay('2026-02-28T00:00')).toBe(false);
  });

  it('suma días y cuenta los dos extremos', () => {
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(countDays({ from: '2026-03-09', to: '2026-03-15' })).toBe(7);
  });

  it('los periodos fijos', () => {
    const today = '2026-03-15';
    expect(presetPeriod('7', today)).toEqual({
      from: '2026-03-09',
      to: '2026-03-15',
    });
    expect(presetPeriod('30', today)).toEqual({
      from: '2026-02-14',
      to: '2026-03-15',
    });
    expect(presetPeriod('90', today)).toEqual({
      from: '2025-12-16',
      to: '2026-03-15',
    });
    expect(presetPeriod('month', today)).toEqual({
      from: '2026-03-01',
      to: '2026-03-15',
    });
    expect(presetPeriod('last_month', today)).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
    expect(presetPeriod('last_month', '2026-01-10')).toEqual({
      from: '2025-12-01',
      to: '2025-12-31',
    });
  });

  it('reconoce un periodo fijo', () => {
    expect(
      matchPreset({ from: '2026-03-09', to: '2026-03-15' }, '2026-03-15')
    ).toBe('7');
    expect(
      matchPreset({ from: '2026-03-02', to: '2026-03-04' }, '2026-03-15')
    ).toBeNull();
  });

  it('el periodo anterior dura lo mismo y termina la víspera', () => {
    expect(previousPeriod({ from: '2026-03-08', to: '2026-03-14' })).toEqual({
      from: '2026-03-01',
      to: '2026-03-07',
    });
    expect(previousPeriod({ from: '2026-03-01', to: '2026-03-01' })).toEqual({
      from: '2026-02-28',
      to: '2026-02-28',
    });
  });

  it('lee el periodo de la petición', () => {
    const today = '2026-03-15';
    expect(readPeriod(null, null, today)).toEqual(presetPeriod('30', today));
    expect(readPeriod('2026-03-01', null, today)).toBeNull();
    expect(readPeriod(null, '2026-03-01', today)).toBeNull();
    expect(readPeriod('2026-03-10', '2026-03-01', today)).toBeNull();
    expect(readPeriod('2026-02-30', '2026-03-01', today)).toBeNull();
    // 367 días no valen; 366 sí.
    expect(readPeriod('2025-01-01', '2026-01-02', today)).toBeNull();
    expect(readPeriod('2025-01-01', '2026-01-01', today)).toEqual({
      from: '2025-01-01',
      to: '2026-01-01',
    });
    expect(readPeriod('2026-03-10', '2026-03-20', today)).toEqual({
      from: '2026-03-10',
      to: '2026-03-20',
    });
  });
});
