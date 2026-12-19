import { supabaseAdminTyped } from '@/lib/supabase/admin';
import type { CronResult } from '@/lib/observability/cron';
import { log } from '@/lib/observability/log';
import { deliverScheduledMessage } from './deliver';
import { SCHEDULE_LEASE_SECONDS } from './store';

export async function sendDueScheduledMessages({
  budgetMs = 40_000,
  maxPerRun = 20,
} = {}): Promise<CronResult> {
  const end = Date.now() + budgetMs;
  const db = supabaseAdminTyped();
  const counts = { sent: 0, cancelled: 0, failed: 0, retry: 0, lost: 0 };
  let failures = 0;
  for (let handled = 0; handled < maxPerRun && Date.now() < end; handled++) {
    const { data, error } = await db.rpc('claim_due_scheduled_message', {
      p_lease_seconds: SCHEDULE_LEASE_SECONDS,
    });
    if (error) throw error;
    const row = data?.[0];
    if (!row) break;
    if (!row.lease_token) throw new Error('Missing scheduled message lease');
    try {
      const result = await deliverScheduledMessage(
        { ...row, lease_token: row.lease_token },
        { kind: 'scheduled' }
      );
      counts[result.status]++;
    } catch (error) {
      failures++;
      log.error('scheduled.failed', {
        accountId: row.account_id,
        conversationId: row.conversation_id,
        error,
      });
    }
  }
  const { data, error } = await db
    .from('scheduled_messages')
    .select('next_attempt_at')
    .eq('status', 'pending')
    .lte('next_attempt_at', new Date().toISOString())
    .order('next_attempt_at')
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return {
    processed: counts.sent,
    failed: failures,
    cancelled: counts.cancelled,
    not_sent: counts.failed,
    retried: counts.retry,
    lost: counts.lost,
    oldestPendingAt: data?.next_attempt_at ?? null,
  };
}
