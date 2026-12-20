import { log, withLogContext } from '@/lib/observability/log';
import type { CronResult } from '@/lib/observability/cron';
import { supabaseAdminTyped } from '@/lib/supabase/admin';
import { sendMetaConversion, type SendTally } from './meta/send';
import { LEASE_SECONDS, MAX_EVENTS_PER_RUN, RUN_BUDGET_MS } from './policy';
import type { ConversionEventRow } from './types';

/** Quién envía cada destino. */
const SENDERS: Record<string, (row: ConversionEventRow) => Promise<SendTally>> =
  {
    meta: sendMetaConversion,
  };

/** Anota lo que falte, recupera reservas caducadas y envía lo vencido, una fila a la vez. */
export async function dispatchDueConversions(options?: {
  budgetMs?: number;
  maxEvents?: number;
}): Promise<CronResult> {
  const budgetMs = options?.budgetMs ?? RUN_BUDGET_MS;
  const maxEvents = options?.maxEvents ?? MAX_EVENTS_PER_RUN;
  const deadline = Date.now() + budgetMs;
  const tally: Record<SendTally, number> = {
    sent: 0,
    skipped: 0,
    retried: 0,
    failed: 0,
    unknown: 0,
    lost: 0,
  };
  let errors = 0;
  const db = supabaseAdminTyped();

  const enqueue = await db.rpc('meta_conversion_enqueue', {});
  if (enqueue.error) throw enqueue.error;
  const enqueued = enqueue.data ?? 0;

  const recover = await db.rpc('conversion_recover_stale');
  if (recover.error) throw recover.error;
  const recovered = recover.data ?? 0;

  for (
    let handled = 0;
    handled < maxEvents && Date.now() < deadline;
    handled++
  ) {
    const claim = await db.rpc('conversion_claim_due', {
      p_lease_seconds: LEASE_SECONDS,
    });
    if (claim.error) throw claim.error;
    const row = claim.data?.[0];
    if (!row) break;

    const sender = SENDERS[row.destination];
    if (!sender) {
      if (row.lease_token) {
        await db.rpc('conversion_finish', {
          p_id: row.id,
          p_token: row.lease_token,
          p_outcome: 'failed',
          p_reason: 'not_configured',
          p_detail: 'unknown destination',
        });
      }
      tally.failed += 1;
      continue;
    }
    try {
      const result = await withLogContext({ accountId: row.account_id }, () =>
        sender(row)
      );
      tally[result] += 1;
    } catch (error) {
      // La reserva caduca y `conversion_recover_stale` decide qué pasa con la fila.
      log.error('conversions.dispatch_failed', {
        accountId: row.account_id,
        code: row.destination,
        error,
      });
      errors += 1;
    }
  }

  const { data: oldest, error: oldestError } = await db
    .from('conversion_events')
    .select('next_attempt_at')
    .eq('status', 'pending')
    .lte('next_attempt_at', new Date().toISOString())
    .order('next_attempt_at')
    .limit(1)
    .maybeSingle();
  if (oldestError) throw oldestError;

  return {
    processed:
      tally.sent + tally.skipped + tally.retried + tally.failed + tally.unknown,
    failed: errors,
    oldestPendingAt: oldest?.next_attempt_at ?? null,
    enqueued,
    recovered,
    sent: tally.sent,
    skipped: tally.skipped,
    retried: tally.retried,
    unknown: tally.unknown,
    lost: tally.lost,
    /** Ventas que Meta rechazó o que no se pudieron enviar; no cuenta como fallo de la tarea. */
    rejected: tally.failed,
  };
}
