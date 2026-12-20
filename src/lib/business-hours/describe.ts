import { readAiStatus } from '@/lib/ai/status';
import { DEFAULT_TIME_ZONE, isTimeZone } from '@/lib/i18n/time-zone';
import { supabaseAdmin } from '@/lib/supabase/admin';

import { loadBusinessHours, suggestedSchedule } from './settings';

/** Lo que devuelven `GET /api/business-hours` y los verbos que lo cambian. */
export async function describeBusinessHours(accountId: string) {
  const db = supabaseAdmin();
  const stored = await loadBusinessHours(db, accountId);
  let schedule = stored?.schedule;
  let fromCalls = false;
  let zone = stored?.timeZone;
  if (!stored) {
    ({ schedule, fromCalls } = await suggestedSchedule(db, accountId));
    const account = await db
      .from('accounts')
      .select('timezone')
      .eq('id', accountId)
      .single();
    if (account.error) throw account.error;
    zone = isTimeZone(account.data.timezone)
      ? account.data.timezone
      : DEFAULT_TIME_ZONE;
  }
  const ai = await readAiStatus(db, accountId);
  return Response.json(
    {
      configured: !!stored,
      time_zone: zone,
      away_enabled: stored?.awayEnabled ?? false,
      schedule,
      away_message: stored?.message ?? '',
      pause:
        stored?.pause && stored.pause.until.getTime() > Date.now()
          ? stored.pause
          : null,
      suggested_from_calls: fromCalls,
      ai_auto_reply: ai.state === 'active',
      auto_responder: ai.automation,
    },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
