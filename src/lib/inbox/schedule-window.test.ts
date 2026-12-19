import { expect, it } from 'vitest';
import {
  canSendFreeText,
  checkScheduledAt,
  retryDelayMs,
  scheduleBounds,
} from './schedule-window';
const now = Date.parse('2026-12-16T12:00:00Z');
const anchor = new Date(now - 3 * 3600_000).toISOString();
it('reserva margen antes del cierre y exige dos minutos de antelación', () => {
  expect(scheduleBounds(anchor, now)).toMatchObject({
    state: 'open',
    earliest: now + 120_000,
    latest: now + 21 * 3600_000 - 900_000,
  });
  expect(checkScheduledAt(now + 60_000, anchor, now)).toBe('too_soon');
  expect(
    canSendFreeText(new Date(now - 24 * 3600_000 + 120_000).toISOString(), now)
  ).toBe(false);
  expect([1, 2, 3].map(retryDelayMs)).toEqual([60_000, 180_000, null]);
});
