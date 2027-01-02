import { withRoute } from '@/lib/auth/guard';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { deliverScheduledMessage } from '@/lib/scheduled-messages/deliver';
import {
  manageableScheduled,
  scheduleError,
  SCHEDULE_ACCESS,
  type ScheduleParams,
} from '@/lib/scheduled-messages/http';
import { SCHEDULE_LEASE_SECONDS } from '@/lib/scheduled-messages/store';
import { supabaseAdminTyped } from '@/lib/supabase/admin';

export const POST = withRoute(
  { ...SCHEDULE_ACCESS, mobile: true },
  async (ctx, _request, { params }: ScheduleParams) => {
    const { id } = await params;
    const row = await manageableScheduled(ctx, id);
    if (row instanceof Response) return row;
    if (row.status !== 'pending') return scheduleError(409, 'already_sending');
    const limit = checkRateLimit(`send:${ctx.userId}`, RATE_LIMITS.send);
    if (!limit.success) return rateLimitResponse(limit);
    const { data, error } = await supabaseAdminTyped().rpc(
      'claim_scheduled_message_now',
      {
        p_account: ctx.accountId,
        p_id: id,
        p_lease_seconds: SCHEDULE_LEASE_SECONDS,
      }
    );
    if (error) throw error;
    const claimed = data?.[0];
    if (!claimed?.lease_token) return scheduleError(409, 'already_sending');
    const result = await deliverScheduledMessage(
      { ...claimed, lease_token: claimed.lease_token },
      { kind: 'manual', userId: ctx.userId }
    );
    switch (result.status) {
      case 'sent':
        return Response.json({ status: 'sent', message_id: result.messageId });
      case 'retry':
        return scheduleError(502, 'send_failed');
      case 'lost':
        return scheduleError(409, 'already_sending');
      default:
        return scheduleError(422, result.reason);
    }
  }
);
