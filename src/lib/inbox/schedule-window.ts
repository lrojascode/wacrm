import { dayKey, fromWallTime } from '@/lib/i18n/time-zone';
import { WINDOW_MS } from './session-window';
const MINUTE = 60_000;
export const SCHEDULE_MARGIN_MS = 15 * MINUTE;
export const SCHEDULE_MIN_LEAD_MS = 2 * MINUTE;
export const SERVER_MIN_LEAD_MS = MINUTE;
export const SEND_CUTOFF_MS = 2 * MINUTE;
export const MAX_LATE_MS = 30 * MINUTE;
export const SCHEDULED_TEXT_MAX = 4096;
export const MAX_PENDING_PER_CONVERSATION = 3;
export const MAX_PENDING_PER_ACCOUNT = 200;
export const MAX_SEND_ATTEMPTS = 3;
export const RETRY_DELAYS_MS: readonly number[] = [MINUTE, 3 * MINUTE];
export const floorMinute = (at: number) => Math.floor(at / MINUTE) * MINUTE;
const ceilMinute = (at: number) => Math.ceil(at / MINUTE) * MINUTE;

export type ScheduleBounds =
  | { state: 'never' | 'expired' | 'closing' }
  | { state: 'open'; earliest: number; latest: number; closesAt: number };
export function scheduleBounds(
  lastCustomerAt: string | null,
  now: number,
  lead = SCHEDULE_MIN_LEAD_MS
): ScheduleBounds {
  const anchor = Date.parse(lastCustomerAt ?? '');
  if (!Number.isFinite(anchor)) return { state: 'never' };
  const closesAt = anchor + WINDOW_MS;
  if (closesAt <= now) return { state: 'expired' };
  const latest = floorMinute(closesAt - SCHEDULE_MARGIN_MS);
  const earliest = ceilMinute(now + lead);
  return earliest > latest
    ? { state: 'closing' }
    : { state: 'open', earliest, latest, closesAt };
}

export type ScheduleCheck =
  'ok' | 'invalid' | 'never' | 'expired' | 'closing' | 'too_soon' | 'too_late';
export function checkScheduledAt(
  at: number,
  anchor: string | null,
  now: number,
  options: { lead?: number; skipLead?: boolean } = {}
): ScheduleCheck {
  if (!Number.isFinite(at)) return 'invalid';
  const lead = options.skipLead ? 0 : (options.lead ?? SCHEDULE_MIN_LEAD_MS);
  const bounds = scheduleBounds(anchor, now, lead);
  if (bounds.state !== 'open') return bounds.state;
  if (at > bounds.latest) return 'too_late';
  return !options.skipLead && at < now + lead ? 'too_soon' : 'ok';
}
export function canSendFreeText(anchor: string | null, now: number) {
  return Date.parse(anchor ?? '') + WINDOW_MS - SEND_CUTOFF_MS > now;
}
export function sendDeadline(at: number, anchor: string) {
  return Math.min(
    at + MAX_LATE_MS,
    Date.parse(anchor) + WINDOW_MS - SEND_CUTOFF_MS
  );
}
export function retryDelayMs(attempts: number): number | null {
  return RETRY_DELAYS_MS[attempts - 1] ?? null;
}
export type SchedulePresetKey = 'in1h' | 'in3h' | 'tomorrow9' | 'latest';
export interface SchedulePreset {
  key: SchedulePresetKey;
  at: number;
}
export function schedulePresets(
  bounds: Extract<ScheduleBounds, { state: 'open' }>,
  now: number,
  zone: string
): SchedulePreset[] {
  const [y, m, d] = dayKey(new Date(now), zone).split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  const presets: SchedulePreset[] = [
    { key: 'in1h', at: ceilMinute(now + 60 * MINUTE) },
    { key: 'in3h', at: ceilMinute(now + 180 * MINUTE) },
    { key: 'tomorrow9', at: fromWallTime(`${day}T09:00`, zone).getTime() },
    { key: 'latest', at: bounds.latest },
  ];
  return presets.filter(
    ({ at }, i) =>
      at >= bounds.earliest &&
      at <= bounds.latest &&
      presets.findIndex((p) => p.at === at) === i
  );
}
