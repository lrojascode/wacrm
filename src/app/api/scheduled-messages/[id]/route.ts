import { withRoute } from '@/lib/auth/guard';
import { log } from '@/lib/observability/log';
import {
  checkWindow,
  manageableScheduled,
  scheduledInput,
  scheduleError,
  SCHEDULE_ACCESS,
  type ScheduleParams,
} from '@/lib/scheduled-messages/http';
import { schedulerRunning } from '@/lib/scheduled-messages/scheduler';
import { lastCustomerMessageAt } from '@/lib/scheduled-messages/store';
import { SCHEDULED_COLUMNS } from '@/lib/scheduled-messages/types';
import { supabaseAdminTyped } from '@/lib/supabase/admin';

export const PATCH = withRoute(
  { ...SCHEDULE_ACCESS, mobile: true },
  async (ctx, request, { params }: ScheduleParams) => {
    const { id } = await params;
    const row = await manageableScheduled(ctx, id);
    if (row instanceof Response) return row;
    const input = await scheduledInput(request, false);
    if (input instanceof Response) return input;
    if (row.status !== 'pending') return scheduleError(409, 'already_sending');
    if (!(await schedulerRunning()))
      return scheduleError(503, 'scheduler_unavailable');
    const anchor = checkWindow(
      input.at,
      await lastCustomerMessageAt(ctx.accountId, row.conversation_id),
      input.at === Date.parse(row.scheduled_at)
    );
    if (anchor instanceof Response) return anchor;
    const at = new Date(input.at).toISOString();
    const { data, error } = await supabaseAdminTyped()
      .from('scheduled_messages')
      .update({
        content_text: input.text,
        scheduled_at: at,
        next_attempt_at: at,
        anchor_customer_at: anchor,
        cancel_on_reply: input.cancelOnReply,
        attempts: 0,
        failure_detail: null,
      })
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .eq('status', 'pending')
      .select(SCHEDULED_COLUMNS)
      .maybeSingle();
    if (error?.code === '23514') return scheduleError(422, 'too_late');
    if (error) throw error;
    if (!data) return scheduleError(409, 'already_sending');
    log.event('scheduled.updated', {
      conversationId: row.conversation_id,
      scheduledId: id,
    });
    return Response.json({ scheduled: data });
  }
);

export const DELETE = withRoute(
  { ...SCHEDULE_ACCESS, mobile: true },
  async (ctx, _request, { params }: ScheduleParams) => {
    const { id } = await params;
    const row = await manageableScheduled(ctx, id);
    if (row instanceof Response) return row;
    const db = supabaseAdminTyped();
    const now = new Date().toISOString();
    if (row.status === 'pending') {
      const { data, error } = await db
        .from('scheduled_messages')
        .update({
          status: 'cancelled',
          reason: 'user',
          finished_at: now,
        })
        .eq('id', id)
        .eq('account_id', ctx.accountId)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle();
      if (error) throw error;
      if (!data) return scheduleError(409, 'already_sending');
      log.event('scheduled.cancelled', {
        conversationId: row.conversation_id,
        scheduledId: id,
      });
    } else if (row.status === 'cancelled' || row.status === 'failed') {
      const { error } = await db
        .from('scheduled_messages')
        .update({ dismissed_at: now })
        .eq('id', id)
        .eq('account_id', ctx.accountId)
        .in('status', ['cancelled', 'failed'])
        .is('dismissed_at', null);
      if (error) throw error;
    } else {
      return scheduleError(409, 'already_sending');
    }
    return Response.json({ ok: true });
  }
);
