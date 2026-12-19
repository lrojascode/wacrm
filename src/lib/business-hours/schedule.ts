import { minutesOfDay } from '@/lib/automations/engine-time';
import { dayKey, fromWallTime } from '@/lib/i18n/time-zone';

export const WEEKDAYS = ['1', '2', '3', '4', '5', '6', '7'] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export interface Slot {
  from: string;
  to: string;
}
export type WeeklySchedule = Record<Weekday, Slot[]>;
export const MAX_SLOTS_PER_DAY = 3;
const DAY = 1440;
export const WEEK_MINUTES = 7 * DAY;
export const EMPTY_SCHEDULE: WeeklySchedule = {
  '1': [],
  '2': [],
  '3': [],
  '4': [],
  '5': [],
  '6': [],
  '7': [],
};
export const DEFAULT_SCHEDULE = Object.fromEntries(
  WEEKDAYS.map((day) => [
    day,
    day <= '5' ? [{ from: '09:00', to: '18:00' }] : [],
  ])
) as WeeklySchedule;

export interface Pause {
  from: Date;
  until: Date;
}
export interface BusinessHours {
  timeZone: string;
  schedule: WeeklySchedule;
  pause?: Pause | null;
}
export interface BusinessStatus {
  open: boolean;
  closesAt: Date | null;
  opensAt: Date | null;
  closedSince: Date | null;
}
export type ScheduleError =
  { code: 'invalid_schedule' } | { code: 'overlap'; day: Weekday };
type Piece = { start: number; end: number; day: Weekday };
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const invalid = { ok: false, error: { code: 'invalid_schedule' } } as const;
const noTransition = { closesAt: null, opensAt: null, closedSince: null };

function minutes(time: string) {
  const [hour, minute] = time.split(':').map(Number);
  return hour * 60 + minute;
}
function pieces(schedule: WeeklySchedule): Piece[] {
  return WEEKDAYS.flatMap((day, dayIndex) =>
    schedule[day].flatMap(({ from, to }) => {
      const start = dayIndex * DAY + minutes(from);
      const end = dayIndex * DAY + minutes(to) + (to < from ? DAY : 0);
      if (end <= WEEK_MINUTES) return [{ start, end, day }];
      return [
        { start, end: WEEK_MINUTES, day },
        { start: 0, end: end - WEEK_MINUTES, day },
      ];
    })
  ).sort((a, b) => a.start - b.start);
}
export function parseSchedule(
  value: unknown
):
  { ok: true; schedule: WeeklySchedule } | { ok: false; error: ScheduleError } {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return invalid;
  const input = value as Record<string, unknown>;
  if (Object.keys(input).length !== WEEKDAYS.length) return invalid;
  const schedule = { ...EMPTY_SCHEDULE };
  for (const day of WEEKDAYS) {
    const slots = input[day];
    if (
      !Object.hasOwn(input, day) ||
      !Array.isArray(slots) ||
      slots.length > MAX_SLOTS_PER_DAY
    )
      return invalid;
    schedule[day] = [];
    for (const slot of slots) {
      if (!slot || typeof slot !== 'object' || Array.isArray(slot))
        return invalid;
      const { from, to } = slot;
      if (
        typeof from !== 'string' ||
        typeof to !== 'string' ||
        !CLOCK.test(from) ||
        (!CLOCK.test(to) && to !== '24:00') ||
        from === to
      )
        return invalid;
      schedule[day].push({ from, to });
    }
    schedule[day].sort((a, b) => a.from.localeCompare(b.from));
  }
  let end = 0;
  for (const piece of pieces(schedule)) {
    if (piece.start < end)
      return { ok: false, error: { code: 'overlap', day: piece.day } };
    end = piece.end;
  }
  return { ok: true, schedule };
}
function weeklyStatus(
  schedule: WeeklySchedule,
  zone: string,
  at: Date
): BusinessStatus {
  const ranges: Array<{ start: number; end: number }> = [];
  for (const { start, end } of pieces(schedule)) {
    const last = ranges.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else ranges.push({ start, end });
  }
  const first = ranges[0];
  const last = ranges.at(-1);
  if (!first || !last) return { open: false, ...noTransition };
  if (first.start === 0 && first.end === WEEK_MINUTES)
    return { open: true, ...noTransition };
  const [year, month, day] = dayKey(at, zone).split('-').map(Number);
  const weekday =
    (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
  const position = weekday * DAY + minutesOfDay(at, zone);
  const instant = (offset: number) => {
    const dayOffset = Math.floor(offset / DAY);
    const minute = offset - dayOffset * DAY;
    const date = new Date(Date.UTC(year, month - 1, day + dayOffset - weekday))
      .toISOString()
      .slice(0, 10);
    return fromWallTime(`${date}T${formatClock(minute)}`, zone);
  };
  const open = ranges.find(
    ({ start, end }) => start <= position && position < end
  );
  if (open) {
    const closes =
      open.end === WEEK_MINUTES && first.start === 0
        ? WEEK_MINUTES + first.end
        : open.end;
    return { open: true, ...noTransition, closesAt: instant(closes) };
  }
  const next =
    ranges.find((range) => range.start > position)?.start ??
    first.start + WEEK_MINUTES;
  const previous =
    ranges.findLast((range) => range.end <= position)?.end ??
    last.end - WEEK_MINUTES;
  return {
    open: false,
    closesAt: null,
    opensAt: instant(next),
    closedSince: instant(previous),
  };
}
function formatClock(minute: number) {
  return [Math.floor(minute / 60), minute % 60]
    .map((value) => String(value).padStart(2, '0'))
    .join(':');
}
export function businessStatus(
  { schedule, timeZone, pause }: BusinessHours,
  at: Date
): BusinessStatus {
  if (!pause || at < pause.from || at >= pause.until)
    return weeklyStatus(schedule, timeZone, at);
  const start = weeklyStatus(schedule, timeZone, pause.from);
  const end = weeklyStatus(schedule, timeZone, pause.until);
  return {
    open: false,
    closesAt: null,
    opensAt: end.open ? pause.until : end.opensAt,
    closedSince: start.open ? pause.from : start.closedSince,
  };
}
export function isOpenAt(hours: BusinessHours, at: Date): boolean {
  return businessStatus(hours, at).open;
}
