// GET  /api/reports/losses/analysis — estado del análisis con IA del periodo.
// POST /api/reports/losses/analysis — empieza uno (administración).
// Gasta la cuenta de IA de la empresa: la empresa es siempre la de la sesión.
import { after } from 'next/server';

import { withRoute } from '@/lib/auth/guard';
import { hasMinRole } from '@/lib/auth/roles';
import { isUuid } from '@/lib/http/uuid';
import { log } from '@/lib/observability/log';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { driveLossAnalysis } from '@/lib/reports/loss-analysis-job';
import {
  analysisError,
  findPipeline,
  MAX_ANALYSIS_DAYS,
  readLossAnalysisRun,
  readLossAnalysisStatus,
  startLossAnalysis,
} from '@/lib/reports/loss-analysis';
import { countDays, readPeriod } from '@/lib/reports/loss-period';
import { accountToday } from '@/lib/reports/losses';

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const PERMISSIONS = [
  'reports.read',
  'pipeline.read',
  'conversations.read',
] as const;

export const GET = withRoute(
  { minRole: 'supervisor', permissions: PERMISSIONS },
  async (ctx, request) => {
    const url = new URL(request.url);
    const { today } = await accountToday(ctx.accountId);
    const period = readPeriod(
      url.searchParams.get('from'),
      url.searchParams.get('to'),
      today
    );
    if (!period) return analysisError('invalid_period');
    const pipeline = await findPipeline(
      ctx.accountId,
      url.searchParams.get('pipeline') || null
    );
    if (!pipeline.ok) return analysisError(pipeline.code);

    const status = await readLossAnalysisStatus(
      ctx.accountId,
      hasMinRole(ctx.role, 'admin'),
      true,
      period,
      pipeline.id
    );
    return Response.json(status, { headers: NO_STORE });
  }
);

export const POST = withRoute(
  { minRole: 'admin', permissions: PERMISSIONS },
  async (ctx, request) => {
    const limit = checkRateLimit(
      `loss-analysis:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body: unknown = await request.json().catch(() => null);
    if (body === null || typeof body !== 'object' || Array.isArray(body))
      return analysisError('invalid_request');
    const { request_id, from, to, pipeline_id } = body as Record<
      string,
      unknown
    >;
    if (!isUuid(request_id)) return analysisError('invalid_request');
    if (
      pipeline_id !== undefined &&
      pipeline_id !== null &&
      !isUuid(pipeline_id)
    )
      return analysisError('invalid_request');

    const { today } = await accountToday(ctx.accountId);
    const period =
      typeof from === 'string' && typeof to === 'string'
        ? readPeriod(from, to, today)
        : null;
    if (!period || countDays(period) > MAX_ANALYSIS_DAYS)
      return analysisError('invalid_period');

    const started = await startLossAnalysis(ctx.accountId, ctx.userId, {
      requestId: request_id,
      period,
      pipelineId: pipeline_id ?? null,
      origin: 'manual',
    });
    if (!started.ok) return analysisError(started.error, started.runId);

    // Adelanta al cron: el trabajo ya está en la cola.
    after(() => driveLossAnalysis(ctx.accountId, started.runId));
    log.event('loss_analysis.requested', { runId: started.runId });

    const view = await readLossAnalysisRun(ctx.accountId, started.runId, true);
    if (!view) return analysisError('run_not_found');
    return Response.json(view, { status: 201, headers: NO_STORE });
  }
);
