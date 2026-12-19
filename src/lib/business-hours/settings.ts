import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_TIME_ZONE, isTimeZone } from '@/lib/i18n/time-zone';
import { log } from '@/lib/observability/log';
import {
  DEFAULT_SCHEDULE,
  EMPTY_SCHEDULE,
  parseSchedule,
  WEEKDAYS,
  type Pause,
  type WeeklySchedule,
} from './schedule';

export interface StoredBusinessHours {
  awayEnabled: boolean;
  schedule: WeeklySchedule;
  message: string;
  pause: Pause | null;
  timeZone: string;
}

export async function loadBusinessHours(
  db: SupabaseClient,
  accountId: string
): Promise<StoredBusinessHours | null> {
  const { data, error } = await db
    .from('business_hours')
    .select('schedule, away_enabled, away_message, closed_from, closed_until')
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const account = await db
    .from('accounts')
    .select('timezone')
    .eq('id', accountId)
    .single();
  if (account.error) throw account.error;
  const parsed = parseSchedule(data.schedule);
  if (!parsed.ok) log.error('business_hours.invalid_schedule', { accountId });
  const zone = account.data.timezone;
  return {
    awayEnabled: parsed.ok && data.away_enabled === true,
    schedule: parsed.ok ? parsed.schedule : EMPTY_SCHEDULE,
    message: data.away_message,
    pause:
      data.closed_from && data.closed_until
        ? {
            from: new Date(data.closed_from),
            until: new Date(data.closed_until),
          }
        : null,
    timeZone: isTimeZone(zone) ? zone : DEFAULT_TIME_ZONE,
  };
}

export async function suggestedSchedule(db: SupabaseClient, accountId: string) {
  const { data, error } = await db
    .from('call_workspace_settings')
    .select('weekdays, work_start, work_end')
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return { schedule: DEFAULT_SCHEDULE, fromCalls: false };
  const days = new Set<number>(data.weekdays ?? []);
  const proposed = Object.fromEntries(
    WEEKDAYS.map((day) => [
      day,
      days.has(Number(day))
        ? [
            {
              from: data.work_start?.slice(0, 5),
              to: data.work_end?.slice(0, 5),
            },
          ]
        : [],
    ])
  );
  const parsed = parseSchedule(proposed);
  return parsed.ok
    ? { schedule: parsed.schedule, fromCalls: true }
    : { schedule: DEFAULT_SCHEDULE, fromCalls: false };
}
