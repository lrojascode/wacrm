// Análisis de pérdidas con IA: los dos trabajos de la cola. Servidor.
//
// Importarlo solo registra los manejadores. Lo importa `src/lib/jobs/handlers.ts`.
// Las tablas `loss_analysis_*` se leen con `supabaseAdmin()` sin tipar y toda
// consulta filtra por `account_id` a mano.
import type { SupabaseClient } from '@supabase/supabase-js';

import { loadAiConfig } from '@/lib/ai/config';
import { generateReply } from '@/lib/ai/generate';
import { isTransientProviderError } from '@/lib/ai/providers/shared';
import { AiError } from '@/lib/ai/types';
import { logAiUsage } from '@/lib/ai/usage';
import {
  drainJobs,
  enqueue,
  registerHandler,
  type JobContext,
} from '@/lib/jobs';
import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';

import {
  armWeeklyLossAnalysis,
  lastWeek,
  readLossAnalysisSettings,
  startLossAnalysis,
} from './loss-analysis';
import { accountToday } from './losses';
import { lossAnalysisPrompt, parseLossVerdict } from './loss-verdict';
import { loadLossTranscript } from './loss-transcript';

export const LOSS_ANALYSIS_JOB = 'loss.analysis';
export const LOSS_WEEKLY_JOB = 'loss.analysis.weekly';
const JOB_ATTEMPTS = 3;
const SLICE_MS = 20_000;
const ITEM_ATTEMPTS = 2;
const FAILED_IN_A_ROW = 5;
const DRIVE_MS = 15 * 60_000;

type RunStatus = 'done' | 'failed' | 'stopped';

/** Cierra el análisis y deja `skipped` lo que quedó sin leer. */
async function finishRun(
  accountId: string,
  runId: string,
  status: RunStatus,
  stopReason: string | null
): Promise<void> {
  const db = supabaseAdmin();
  const now = new Date().toISOString();
  const { error } = await db
    .from('loss_analysis_runs')
    .update({ status, stop_reason: stopReason, finished_at: now })
    .eq('account_id', accountId)
    .eq('id', runId)
    .in('status', ['queued', 'running']);
  if (error) throw error;
  const skipped = await db
    .from('loss_analysis_items')
    .update({
      status: 'skipped',
      error_code: stopReason ?? 'finished',
      finished_at: now,
    })
    .eq('account_id', accountId)
    .eq('run_id', runId)
    .eq('status', 'pending');
  if (skipped.error) throw skipped.error;
}

interface PendingItem {
  id: string;
  seq: number;
  conversation_id: string;
  window_start: string;
  window_end: string;
  reason_id: string | null;
  tokens_estimated: number;
  tokens_used: number;
  attempts: number;
}

async function updateItem(
  db: SupabaseClient,
  accountId: string,
  itemId: string,
  fields: Record<string, unknown>
): Promise<void> {
  const { error } = await db
    .from('loss_analysis_items')
    .update(fields)
    .eq('account_id', accountId)
    .eq('id', itemId)
    .eq('status', 'pending');
  if (error) throw error;
}

/** Un código de error que cumple la restricción de la tabla. */
function errorCode(error: AiError): string {
  const code = error.code
    .toLowerCase()
    .replace(/[^a-z_]/g, '_')
    .slice(0, 40);
  return /^[a-z_]{1,40}$/.test(code) ? code : 'provider_error';
}

async function runStatus(
  db: SupabaseClient,
  accountId: string,
  runId: string
): Promise<string | null> {
  const { data, error } = await db
    .from('loss_analysis_runs')
    .select('status')
    .eq('account_id', accountId)
    .eq('id', runId)
    .maybeSingle();
  if (error) throw error;
  return (data as { status: string } | null)?.status ?? null;
}

/** Los últimos `FAILED_IN_A_ROW` chats terminados fallaron todos. */
async function lastFailedInARow(
  db: SupabaseClient,
  accountId: string,
  runId: string
): Promise<boolean> {
  const { data, error } = await db
    .from('loss_analysis_items')
    .select('status')
    .eq('account_id', accountId)
    .eq('run_id', runId)
    .in('status', ['done', 'failed'])
    .order('seq', { ascending: false })
    .limit(FAILED_IN_A_ROW);
  if (error) throw error;
  const rows = (data ?? []) as { status: string }[];
  return (
    rows.length === FAILED_IN_A_ROW &&
    rows.every((row) => row.status === 'failed')
  );
}

/** Cierre: con al menos un chat leído, hecho; sin ninguno, fallido. Solo recuentos en el registro. */
async function closeRun(
  db: SupabaseClient,
  accountId: string,
  runId: string
): Promise<void> {
  const { data, error } = await db
    .from('loss_analysis_items')
    .select('status')
    .eq('account_id', accountId)
    .eq('run_id', runId);
  if (error) throw error;
  const counts = { done: 0, failed: 0, skipped: 0 };
  for (const row of (data ?? []) as { status: string }[]) {
    if (row.status in counts) counts[row.status as keyof typeof counts] += 1;
  }
  if (counts.done > 0) await finishRun(accountId, runId, 'done', null);
  else await finishRun(accountId, runId, 'failed', 'no_results');
  log.event('loss_analysis.finished', { runId, ...counts });
}

/** Un tramo de unos 20 segundos: lee chats hasta que se acaba el tiempo y encola el siguiente. */
export async function runLossAnalysisSlice(
  payload: { runId: string; slice: number },
  job: JobContext
): Promise<void> {
  const db = supabaseAdmin();
  const accountId = job.accountId;
  const { runId, slice } = payload;

  const found = await db
    .from('loss_analysis_runs')
    .select('id, status, token_budget')
    .eq('account_id', accountId)
    .eq('id', runId)
    .maybeSingle();
  if (found.error) throw found.error;
  const run = found.data as {
    id: string;
    status: string;
    token_budget: number;
  } | null;
  // Otro lo terminó, lo paró o se borró.
  if (!run || (run.status !== 'queued' && run.status !== 'running')) return;

  const settings = await readLossAnalysisSettings(accountId);
  if (!settings.enabled) {
    await finishRun(accountId, runId, 'stopped', 'disabled');
    return;
  }

  let config;
  try {
    config = await loadAiConfig(db, accountId);
  } catch {
    // La clave guardada no se puede descifrar.
    await finishRun(accountId, runId, 'failed', 'key_unreadable');
    return;
  }
  if (!config) {
    await finishRun(accountId, runId, 'failed', 'not_configured');
    return;
  }

  if (run.status === 'queued') {
    const now = new Date().toISOString();
    const { error } = await db
      .from('loss_analysis_runs')
      .update({
        status: 'running',
        started_at: now,
        heartbeat_at: now,
        provider: config.provider,
        model: config.model,
      })
      .eq('account_id', accountId)
      .eq('id', runId)
      .eq('status', 'queued');
    if (error) throw error;
  }

  const startedAt = Date.now();
  for (;;) {
    if (job.signal.aborted) throw new Error('aborted');
    if (Date.now() - startedAt > SLICE_MS) {
      await enqueue(
        LOSS_ANALYSIS_JOB,
        accountId,
        { runId, slice: slice + 1 },
        { dedupeKey: `${runId}:${slice + 1}` }
      );
      return;
    }
    // Lo pararon.
    if ((await runStatus(db, accountId, runId)) !== 'running') return;

    const next = await db
      .from('loss_analysis_items')
      .select(
        'id, seq, conversation_id, window_start, window_end, reason_id, tokens_estimated, tokens_used, attempts'
      )
      .eq('account_id', accountId)
      .eq('run_id', runId)
      .eq('status', 'pending')
      .order('seq')
      .limit(1)
      .maybeSingle();
    if (next.error) throw next.error;
    const item = next.data as PendingItem | null;
    if (!item) {
      await closeRun(db, accountId, runId);
      return;
    }

    // Tope real: lo gastado más lo estimado de este chat.
    const spent = await db
      .from('loss_analysis_items')
      .select('tokens_used')
      .eq('account_id', accountId)
      .eq('run_id', runId);
    if (spent.error) throw spent.error;
    const used = ((spent.data ?? []) as { tokens_used: number }[]).reduce(
      (sum, row) => sum + row.tokens_used,
      0
    );
    if (used + item.tokens_estimated > run.token_budget) {
      await finishRun(accountId, runId, 'done', 'budget');
      return;
    }

    const beat = await db
      .from('loss_analysis_runs')
      .update({ heartbeat_at: new Date().toISOString() })
      .eq('account_id', accountId)
      .eq('id', runId);
    if (beat.error) throw beat.error;

    const transcript = await loadLossTranscript(db, accountId, item);
    if (!transcript) {
      await updateItem(db, accountId, item.id, {
        status: 'skipped',
        error_code: 'no_chat',
        finished_at: new Date().toISOString(),
      });
      continue;
    }

    let label: string | null = null;
    if (item.reason_id) {
      const reason = await db
        .from('deal_loss_reasons')
        .select('label')
        .eq('account_id', accountId)
        .eq('id', item.reason_id)
        .maybeSingle();
      if (reason.error) throw reason.error;
      label = (reason.data as { label: string } | null)?.label ?? null;
    }

    let result;
    try {
      result = await generateReply({
        config,
        systemPrompt: lossAnalysisPrompt(label),
        messages: [{ role: 'user', content: transcript.text }],
      });
    } catch (error) {
      // Un fallo nuestro: que la cola lo reintente.
      if (!(error instanceof AiError)) throw error;
      if (error.code === 'invalid_key') {
        await finishRun(accountId, runId, 'failed', 'invalid_key');
        return;
      }
      if (error.code === 'unsupported_provider') {
        await finishRun(accountId, runId, 'failed', 'not_configured');
        return;
      }
      const attempts = item.attempts + 1;
      if (isTransientProviderError(error) && attempts < ITEM_ATTEMPTS) {
        await updateItem(db, accountId, item.id, { attempts });
        await enqueue(
          LOSS_ANALYSIS_JOB,
          accountId,
          { runId, slice: slice + 1 },
          {
            dedupeKey: `${runId}:${slice + 1}`,
            runAt: new Date(Date.now() + 30_000),
          }
        );
        return;
      }
      await updateItem(db, accountId, item.id, {
        status: 'failed',
        attempts,
        error_code: errorCode(error),
        finished_at: new Date().toISOString(),
      });
      if (await lastFailedInARow(db, accountId, runId)) {
        await finishRun(accountId, runId, 'failed', 'provider_unavailable');
        return;
      }
      continue;
    }

    await logAiUsage(db, {
      accountId,
      conversationId: item.conversation_id,
      mode: 'loss_analysis',
      provider: config.provider,
      model: config.model,
      usage: result.usage,
    });
    const tokens = result.usage?.totalTokens ?? item.tokens_estimated;

    const verdict = parseLossVerdict(result.text, transcript.customerText);
    if (!verdict) {
      const attempts = item.attempts + 1;
      if (attempts < ITEM_ATTEMPTS) {
        await updateItem(db, accountId, item.id, {
          attempts,
          tokens_used: item.tokens_used + tokens,
        });
      } else {
        await updateItem(db, accountId, item.id, {
          status: 'failed',
          attempts,
          error_code: 'invalid_output',
          tokens_used: item.tokens_used + tokens,
          finished_at: new Date().toISOString(),
        });
      }
      continue;
    }
    await updateItem(db, accountId, item.id, {
      status: 'done',
      category: verdict.category,
      secondary: verdict.secondary,
      label: verdict.label,
      quote: verdict.quote,
      agrees: verdict.agrees,
      confidence: verdict.confidence,
      tokens_used: item.tokens_used + tokens,
      finished_at: new Date().toISOString(),
    });
  }
}

registerHandler<{ runId: string; slice: number }>(
  LOSS_ANALYSIS_JOB,
  async (payload, job) => {
    try {
      await runLossAnalysisSlice(payload, job);
    } catch (error) {
      if (job.attempt < JOB_ATTEMPTS) throw error;
      // Nadie lo va a reintentar: que quede dicho en la pantalla.
      log.error('loss_analysis.gave_up', { runId: payload.runId, error });
      await finishRun(job.accountId, payload.runId, 'failed', 'interrupted');
    }
  },
  {
    maxAttempts: JOB_ATTEMPTS,
    backoffMs: [10_000, 60_000],
    concurrency: 2,
    perAccount: 1,
    timeoutMs: 120_000,
  }
);

/** El análisis de la semana pasada, y programar el lunes siguiente. */
async function runWeekly(
  _payload: Record<string, never>,
  job: JobContext
): Promise<void> {
  const settings = await readLossAnalysisSettings(job.accountId);
  // La cadena termina; se rearma al guardar los ajustes.
  if (!settings.enabled || !settings.weekly_enabled) return;

  const { today } = await accountToday(job.accountId);
  const result = await startLossAnalysis(job.accountId, null, {
    requestId: crypto.randomUUID(),
    period: lastWeek(today),
    pipelineId: null,
    origin: 'weekly',
  });
  // Sin chats, IA apagada, otro en marcha o ya hecho: ninguno es un fallo.
  if (!result.ok) {
    log.event('loss_analysis.weekly_skipped', { code: result.error });
  }
  await armWeeklyLossAnalysis(job.accountId);
}

registerHandler<Record<string, never>>(LOSS_WEEKLY_JOB, runWeekly, {
  maxAttempts: 3,
  backoffMs: [60_000, 600_000],
  concurrency: 1,
  perAccount: 1,
  timeoutMs: 60_000,
});

export { runWeekly };

const driving = new Set<string>();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Para `after()`: empuja el análisis sin esperar al cron. Nunca lanza. */
export async function driveLossAnalysis(
  accountId: string,
  runId: string
): Promise<void> {
  if (driving.has(runId)) return;
  driving.add(runId);
  const deadline = Date.now() + DRIVE_MS;
  try {
    for (;;) {
      await drainJobs({
        kinds: [LOSS_ANALYSIS_JOB],
        budgetMs: Math.max(0, deadline - Date.now()),
      });
      const status = await runStatus(supabaseAdmin(), accountId, runId);
      const stopping = (globalThis as { __jobsStopping?: boolean })
        .__jobsStopping;
      if (
        (status !== 'queued' && status !== 'running') ||
        stopping ||
        Date.now() > deadline
      )
        return;
      await sleep(2_000);
    }
  } catch (error) {
    log.error('loss_analysis.drive_failed', { runId, error });
  } finally {
    driving.delete(runId);
  }
}
