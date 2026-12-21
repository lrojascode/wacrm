// Análisis de pérdidas con IA: ajustes, estado, arranque y parada. Servidor.
//
// Las tablas `loss_analysis_*` aún no están en `src/types/database.ts`: se leen
// con `supabaseAdmin()` sin tipar. Toda consulta con ese cliente filtra por
// `account_id` a mano.
import { aiReadiness } from '@/lib/ai/summary-run';
import { isUuid } from '@/lib/http/uuid';
import { fromWallTime } from '@/lib/i18n/time-zone';
import { enqueue } from '@/lib/jobs';
import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';

import { LOSS_ANALYSIS_JOB, LOSS_WEEKLY_JOB } from './loss-analysis-job';
import { accountToday } from './losses';
import {
  summarizeAnalysis,
  type AnalysisItem,
  type AnalysisSummary,
} from './loss-objections';
import { addDays, countDays, type Period } from './loss-period';

export interface LossAnalysisSettings {
  enabled: boolean;
  weekly_enabled: boolean;
  sample_size: number;
  token_budget: number;
}
export const DEFAULT_LOSS_ANALYSIS_SETTINGS: LossAnalysisSettings = {
  enabled: false,
  weekly_enabled: false,
  sample_size: 60,
  token_budget: 300_000,
};
export const SAMPLE_CHOICES = [30, 60, 100, 200] as const;
export const BUDGET_CHOICES = [100_000, 300_000, 600_000, 1_000_000] as const;
export const MAX_ANALYSIS_DAYS = 92;

export type LossAnalysisError =
  | 'invalid_request'
  | 'invalid_period'
  | 'disabled'
  | 'ai_not_ready'
  | 'pipeline_not_found'
  | 'already_running'
  | 'too_many_runs'
  | 'nothing_to_read'
  | 'run_not_found';
export const LOSS_ANALYSIS_STATUS: Record<LossAnalysisError, number> = {
  invalid_request: 400,
  invalid_period: 400,
  disabled: 409,
  ai_not_ready: 409,
  pipeline_not_found: 404,
  already_running: 409,
  too_many_runs: 429,
  nothing_to_read: 409,
  run_not_found: 404,
};

export interface LossAnalysisRun {
  id: string;
  origin: 'manual' | 'weekly';
  status: 'queued' | 'running' | 'done' | 'failed' | 'stopped';
  stop_reason: string | null;
  period_from: string;
  period_to: string;
  pipeline_id: string | null;
  lost_total: number;
  eligible_total: number;
  sample_total: number;
  tokens_estimated: number;
  token_budget: number;
  provider: string | null;
  model: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}
export interface LossAnalysisView {
  run: LossAnalysisRun;
  progress: {
    pending: number;
    done: number;
    failed: number;
    skipped: number;
    tokens_used: number;
  };
  summary: AnalysisSummary;
  /** Los chats ya leídos, para abrir la lista de una categoría. */
  items: AnalysisItem[];
}
export interface LossAnalysisStatus {
  can_manage: boolean;
  settings: LossAnalysisSettings;
  ai: 'ready' | 'inactive' | 'missing_key' | 'key_unreadable';
  provider: string | null;
  model: string | null;
  period_too_long: boolean;
  /** Nulo si está apagado, la IA no está lista o el periodo es demasiado largo. */
  estimate: {
    lost: number;
    eligible: number;
    wanted: number;
    sample: number;
    tokens: number;
  } | null;
  /** El análisis más reciente de exactamente este periodo y embudo. */
  run: LossAnalysisView | null;
  /** Un análisis en marcha de la empresa, de este periodo o de otro. */
  active_run_id: string | null;
}

const SETTINGS_COLUMNS = 'enabled, weekly_enabled, sample_size, token_budget';

export async function readLossAnalysisSettings(
  accountId: string
): Promise<LossAnalysisSettings> {
  const { data, error } = await supabaseAdmin()
    .from('loss_analysis_settings')
    .select(SETTINGS_COLUMNS)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw error;
  return (
    (data as LossAnalysisSettings | null) ?? DEFAULT_LOSS_ANALYSIS_SETTINGS
  );
}

export async function saveLossAnalysisSettings(
  accountId: string,
  userId: string,
  next: LossAnalysisSettings
): Promise<LossAnalysisSettings> {
  // Con el autor, para que `audit_log` anote quién lo cambió.
  const { data, error } = await supabaseAdmin(userId)
    .from('loss_analysis_settings')
    .upsert(
      {
        account_id: accountId,
        ...next,
        weekly_enabled: next.enabled && next.weekly_enabled,
        updated_by: userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'account_id' }
    )
    .select(SETTINGS_COLUMNS)
    .single();
  if (error) throw error;
  const saved = data as LossAnalysisSettings;
  if (saved.weekly_enabled) await armWeeklyLossAnalysis(accountId);
  return saved;
}

export async function readLossAnalysisStatus(
  accountId: string,
  canManage: boolean,
  canOpenChat: boolean,
  period: Period,
  pipelineId: string | null
): Promise<LossAnalysisStatus> {
  const db = supabaseAdmin();
  const [settings, ai, config] = await Promise.all([
    readLossAnalysisSettings(accountId),
    aiReadiness(db, accountId),
    db
      .from('ai_configs')
      .select('provider, model')
      .eq('account_id', accountId)
      .maybeSingle(),
  ]);
  if (config.error) throw config.error;

  const periodTooLong = countDays(period) > MAX_ANALYSIS_DAYS;

  let estimate: LossAnalysisStatus['estimate'] = null;
  if (settings.enabled && ai === 'ready' && !periodTooLong) {
    const { data, error } = await db.rpc('loss_analysis_plan', {
      p_account: accountId,
      p_from: period.from,
      p_to: period.to,
      p_pipeline: pipelineId,
      p_sample: settings.sample_size,
      p_budget: settings.token_budget,
    });
    if (error) throw error;
    const plan = data as {
      lost: number;
      eligible: number;
      wanted: number;
      tokens: number;
      items: unknown[];
    } | null;
    // Nunca se devuelven los elementos: llevan ids de chats.
    if (plan) {
      estimate = {
        lost: plan.lost,
        eligible: plan.eligible,
        wanted: plan.wanted,
        sample: plan.items.length,
        tokens: plan.tokens,
      };
    }
  }

  let latest = db
    .from('loss_analysis_runs')
    .select('id')
    .eq('account_id', accountId)
    .eq('period_from', period.from)
    .eq('period_to', period.to);
  latest = pipelineId
    ? latest.eq('pipeline_id', pipelineId)
    : latest.is('pipeline_id', null);
  const [last, active] = await Promise.all([
    latest.order('created_at', { ascending: false }).limit(1),
    db
      .from('loss_analysis_runs')
      .select('id')
      .eq('account_id', accountId)
      .in('status', ['queued', 'running'])
      .maybeSingle(),
  ]);
  if (last.error) throw last.error;
  if (active.error) throw active.error;
  const lastId = (last.data as { id: string }[] | null)?.[0]?.id;
  const run = lastId
    ? await readLossAnalysisRun(accountId, lastId, canOpenChat)
    : null;

  if (canManage && settings.weekly_enabled) {
    // Repara la cadena semanal si se rompió.
    try {
      await armWeeklyLossAnalysis(accountId);
    } catch (error) {
      log.warn('loss_analysis.weekly_not_armed', { error });
    }
  }

  return {
    can_manage: canManage,
    settings,
    ai,
    provider: (config.data as { provider: string } | null)?.provider ?? null,
    model: (config.data as { model: string } | null)?.model ?? null,
    period_too_long: periodTooLong,
    estimate,
    run,
    active_run_id: (active.data as { id: string } | null)?.id ?? null,
  };
}

export async function readLossAnalysisRun(
  accountId: string,
  runId: string,
  canOpenChat: boolean
): Promise<LossAnalysisView | null> {
  const { data, error } = await supabaseAdmin().rpc('loss_analysis_result', {
    p_account: accountId,
    p_run: runId,
    p_with_chat: canOpenChat,
  });
  if (error) throw error;
  if (data == null) return null;
  const result = data as Pick<LossAnalysisView, 'run' | 'progress' | 'items'>;
  return {
    run: result.run,
    progress: result.progress,
    summary: summarizeAnalysis(result.items),
    items: result.items,
  };
}

export async function startLossAnalysis(
  accountId: string,
  userId: string | null,
  input: {
    requestId: string;
    period: Period;
    pipelineId: string | null;
    origin: 'manual' | 'weekly';
  }
): Promise<
  | { ok: true; runId: string; replayed: boolean }
  | { ok: false; error: LossAnalysisError; runId?: string }
> {
  const db = supabaseAdmin();
  if ((await aiReadiness(db, accountId)) !== 'ready') {
    return { ok: false, error: 'ai_not_ready' };
  }
  const { data, error } = await db.rpc('start_loss_analysis', {
    p_account: accountId,
    p_actor: userId,
    p_request: input.requestId,
    p_from: input.period.from,
    p_to: input.period.to,
    p_pipeline: input.pipelineId,
    p_origin: input.origin,
  });
  if (error) throw error;
  const result = data as {
    ok: boolean;
    error?: string;
    run_id?: string;
    replayed?: boolean;
  };
  if (!result.ok) {
    // Una semana ya analizada solo le llega al semanal, que lo ignora.
    if (result.error === 'already_done') {
      return { ok: false, error: 'already_running' };
    }
    return {
      ok: false,
      error: result.error as LossAnalysisError,
      runId: result.run_id,
    };
  }
  const runId = result.run_id as string;
  // También al repetir la petición: la clave evita el duplicado.
  await enqueue(
    LOSS_ANALYSIS_JOB,
    accountId,
    { runId, slice: 0 },
    { dedupeKey: `${runId}:0` }
  );
  return { ok: true, runId, replayed: result.replayed === true };
}

/** Falso si el análisis no es de la empresa. Parar uno ya terminado no cambia nada. */
export async function stopLossAnalysis(
  accountId: string,
  runId: string
): Promise<boolean> {
  const db = supabaseAdmin();
  const existing = await db
    .from('loss_analysis_runs')
    .select('id')
    .eq('account_id', accountId)
    .eq('id', runId)
    .maybeSingle();
  if (existing.error) throw existing.error;
  if (!existing.data) return false;

  const now = new Date().toISOString();
  const stopped = await db
    .from('loss_analysis_runs')
    .update({ status: 'stopped', stop_reason: 'requested', finished_at: now })
    .eq('account_id', accountId)
    .eq('id', runId)
    .in('status', ['queued', 'running'])
    .select('id');
  if (stopped.error) throw stopped.error;
  if ((stopped.data ?? []).length > 0) {
    const skipped = await db
      .from('loss_analysis_items')
      .update({ status: 'skipped', error_code: 'stopped', finished_at: now })
      .eq('account_id', accountId)
      .eq('run_id', runId)
      .eq('status', 'pending');
    if (skipped.error) throw skipped.error;
  }
  return true;
}

/** 0 = lunes … 6 = domingo. */
const weekday = (day: string) =>
  (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

/** La semana pasada completa, de lunes a domingo. */
export function lastWeek(today: string): Period {
  const to = addDays(today, -weekday(today) - 1);
  return { from: addDays(to, -6), to };
}

/** El lunes siguiente; si hoy es lunes, el de la semana que viene. */
export function nextMonday(today: string): string {
  return addDays(today, 7 - weekday(today));
}

/** Programa el análisis del próximo lunes a las 06:00 de la empresa. Repetirlo no duplica. */
export async function armWeeklyLossAnalysis(accountId: string): Promise<void> {
  const { today, timeZone } = await accountToday(accountId);
  const day = nextMonday(today);
  await enqueue(
    LOSS_WEEKLY_JOB,
    accountId,
    {},
    {
      dedupeKey: `week:${day}`,
      runAt: fromWallTime(`${day}T06:00:00`, timeZone),
    }
  );
}

// ---------------------------------------------------------------- rutas

const ERROR_TEXT: Record<LossAnalysisError, string> = {
  invalid_request: 'Invalid request',
  invalid_period: 'Invalid period',
  disabled: 'The analysis is turned off',
  ai_not_ready: 'The AI is off or has no usable key',
  pipeline_not_found: 'Pipeline not found',
  already_running: 'Another analysis is already running',
  too_many_runs: 'Too many analyses today',
  nothing_to_read: 'There are no chats to read in this period',
  run_not_found: 'Analysis not found',
};

/** La interfaz traduce por `code`: el texto es para quien lee los registros. */
export function analysisError(
  code: LossAnalysisError,
  runId?: string | null
): Response {
  return Response.json(
    { error: ERROR_TEXT[code], code, ...(runId ? { run_id: runId } : {}) },
    {
      status: LOSS_ANALYSIS_STATUS[code],
      headers: { 'Cache-Control': 'private, no-store' },
    }
  );
}

/** Un embudo que no es de la empresa no existe. Nulo: todos los embudos. */
export async function findPipeline(
  accountId: string,
  pipeline: string | null
): Promise<
  { ok: true; id: string | null } | { ok: false; code: LossAnalysisError }
> {
  if (pipeline === null) return { ok: true, id: null };
  if (!isUuid(pipeline)) return { ok: false, code: 'invalid_request' };
  const { data, error } = await supabaseAdmin()
    .from('pipelines')
    .select('id')
    .eq('account_id', accountId)
    .eq('id', pipeline)
    .maybeSingle();
  if (error) throw error;
  return data
    ? { ok: true, id: pipeline }
    : { ok: false, code: 'pipeline_not_found' };
}
