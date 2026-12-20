import { withRoute } from '@/lib/auth/guard';
import { describeBusinessHours } from '@/lib/business-hours/describe';
import { validateBusinessHours } from '@/lib/business-hours/input';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const GET = withRoute({ minRole: 'viewer' }, (ctx) =>
  describeBusinessHours(ctx.accountId)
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
  return describeBusinessHours(ctx.accountId);
});
