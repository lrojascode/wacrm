import { expect, it } from 'vitest';
import {
  businessStatus,
  EMPTY_SCHEDULE,
  parseSchedule,
  type WeeklySchedule,
} from './schedule';

const hours = (schedule: WeeklySchedule) => ({
  schedule,
  timeZone: 'America/Lima',
});
it('conserva la apertura de un tramo que cruza al lunes', () => {
  const schedule = { ...EMPTY_SCHEDULE, '7': [{ from: '22:00', to: '06:00' }] };
  const status = businessStatus(
    hours(schedule),
    new Date('2026-12-21T10:00:00Z')
  );
  expect(status.open).toBe(true);
  expect(status.closesAt?.toISOString()).toBe('2026-12-21T11:00:00.000Z');
  expect(
    parseSchedule({ ...schedule, '1': [{ from: '05:00', to: '08:00' }] })
  ).toEqual({ ok: false, error: { code: 'overlap', day: '1' } });
});
it('recalcula la próxima apertura al terminar una pausa fuera del horario', () => {
  const schedule = {
    ...EMPTY_SCHEDULE,
    '1': [{ from: '09:00', to: '18:00' }],
    '2': [{ from: '09:00', to: '18:00' }],
  };
  const pause = {
    from: new Date('2026-12-21T15:00:00Z'),
    until: new Date('2026-12-22T01:00:00Z'),
  };
  const status = businessStatus(
    { ...hours(schedule), pause },
    new Date('2026-12-21T16:00:00Z')
  );
  expect(status.open).toBe(false);
  expect(status.closedSince).toEqual(pause.from);
  expect(status.opensAt?.toISOString()).toBe('2026-12-22T14:00:00.000Z');
});
