import { withRoute } from '@/lib/auth/guard';
import { describeBusinessHours } from '@/lib/business-hours/describe';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

const MIN_AHEAD_MS = 60 * 1000;
const MAX_AHEAD_MS = 60 * 24 * 60 * 60 * 1000;

/** Cierra la empresa desde ahora hasta `until`, o la reabre con `until: null`. */
export const PUT = withRoute({ minRole: 'admin' }, async (ctx, request) => {
  const limit = checkRateLimit(
    `admin:business-hours:${ctx.userId}`,
    RATE_LIMITS.adminAction
  );
  if (!limit.success) return rateLimitResponse(limit);
  const body: unknown = await request.json().catch(() => null);
  const until =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as { until?: unknown }).until
      : undefined;
  if (until !== null && typeof until !== 'string') {
    return Response.json(
      { error: "'until' must be a date or null", code: 'invalid_body' },
      { status: 400 }
    );
  }
  const now = Date.now();
  const updatedAt = new Date(now).toISOString();
  if (until === null) {
    const { error } = await supabaseAdmin()
      .from('business_hours')
      .update({ closed_from: null, closed_until: null, updated_at: updatedAt })
      .eq('account_id', ctx.accountId);
    if (error) throw error;
    return describeBusinessHours(ctx.accountId);
  }
  const end = Date.parse(until);
  if (
    Number.isNaN(end) ||
    end <= now + MIN_AHEAD_MS ||
    end > now + MAX_AHEAD_MS
  ) {
    return Response.json(
      { error: 'Invalid date', code: 'invalid_until' },
      { status: 400 }
    );
  }
  const { data, error } = await supabaseAdmin()
    .from('business_hours')
    .update({
      closed_from: updatedAt,
      closed_until: new Date(end).toISOString(),
      updated_at: updatedAt,
    })
    .eq('account_id', ctx.accountId)
    .select('account_id');
  if (error) throw error;
  if (!data.length) {
    return Response.json(
      { error: 'Save the schedule first', code: 'not_configured' },
      { status: 409 }
    );
  }
  return describeBusinessHours(ctx.accountId);
});
