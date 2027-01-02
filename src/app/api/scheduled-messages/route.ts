import { withRoute } from '@/lib/auth/guard';
import {
  MAX_PENDING_PER_ACCOUNT,
  MAX_PENDING_PER_CONVERSATION,
} from '@/lib/inbox/schedule-window';
import { log } from '@/lib/observability/log';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import {
  checkWindow,
  scheduledInput,
  scheduleError,
  SCHEDULE_ACCESS,
} from '@/lib/scheduled-messages/http';
import { schedulerRunning } from '@/lib/scheduled-messages/scheduler';
import {
  countOpen,
  lastCustomerMessageAt,
} from '@/lib/scheduled-messages/store';
import { SCHEDULED_COLUMNS } from '@/lib/scheduled-messages/types';
import { supabaseAdminTyped } from '@/lib/supabase/admin';

export const POST = withRoute(
  { ...SCHEDULE_ACCESS, mobile: true },
  async (ctx, request) => {
    const limit = checkRateLimit(`schedule:${ctx.userId}`, RATE_LIMITS.send);
    if (!limit.success) return rateLimitResponse(limit);
    const input = await scheduledInput(request, true);
    if (input instanceof Response) return input;
    if (!(await schedulerRunning()))
      return scheduleError(503, 'scheduler_unavailable');
    const { data: chat, error: readError } = await ctx.supabase
      .from('conversations')
      .select('id')
      .eq('id', input.conversationId)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (readError) throw readError;
    if (!chat) return scheduleError(404, 'not_found');
    const anchor = checkWindow(
      input.at,
      await lastCustomerMessageAt(ctx.accountId, input.conversationId)
    );
    if (anchor instanceof Response) return anchor;
    const [inConversation, inAccount] = await countOpen(
      ctx.accountId,
      input.conversationId
    );
    if (inConversation >= MAX_PENDING_PER_CONVERSATION)
      return scheduleError(409, 'limit_conversation');
    if (inAccount >= MAX_PENDING_PER_ACCOUNT)
      return scheduleError(409, 'limit_account');

    const at = new Date(input.at).toISOString();
    const { data, error } = await supabaseAdminTyped()
      .from('scheduled_messages')
      .insert({
        account_id: ctx.accountId,
        conversation_id: input.conversationId,
        created_by: ctx.userId,
        content_text: input.text,
        scheduled_at: at,
        next_attempt_at: at,
        anchor_customer_at: anchor,
        cancel_on_reply: input.cancelOnReply,
      })
      .select(SCHEDULED_COLUMNS)
      .single();
    if (error?.code === '23503') return scheduleError(404, 'not_found');
    if (error?.code === '23514') return scheduleError(422, 'too_late');
    if (error) throw error;
    log.event('scheduled.created', {
      conversationId: input.conversationId,
      scheduledId: data.id,
    });
    return Response.json({ scheduled: data }, { status: 201 });
  }
);
