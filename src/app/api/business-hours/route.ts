import { readAiStatus } from '@/lib/ai/status';
import { withRoute } from '@/lib/auth/guard';
import { validateBusinessHours } from '@/lib/business-hours/input';
import {
  loadBusinessHours,
  suggestedSchedule,
} from '@/lib/business-hours/settings';
import { DEFAULT_TIME_ZONE, isTimeZone } from '@/lib/i18n/time-zone';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

async function describe(accountId: string) {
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

export const GET = withRoute({ minRole: 'viewer' }, (ctx) =>
  describe(ctx.accountId)
);

export const PUT = withRoute({ minRole: 'admin' }, async (ctx, request) => {
  const limit = checkRateLimit(
    `admin:business-hours:${ctx.userId}`,
    RATE_LIMITS.adminAction
  );
  if (!limit.success) return rateLimitResponse(limit);
  const input = validateBusinessHours(await request.json().catch(() => null));
  if (!input.ok) {
    return Response.json(
      {
        error: input.code.replaceAll('_', ' '),
        code: input.code,
        ...('day' in input && { day: input.day }),
        ...('names' in input && { names: input.names }),
      },
      { status: 400 }
    );
  }
  const { error } = await supabaseAdmin()
    .from('business_hours')
    .upsert(
      {
        account_id: ctx.accountId,
        ...input.value,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'account_id' }
    );
  if (error) throw error;
  return describe(ctx.accountId);
});
