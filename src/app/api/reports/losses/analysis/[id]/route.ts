// GET    /api/reports/losses/analysis/[id] — un análisis y lo leído hasta ahora.
// DELETE /api/reports/losses/analysis/[id] — lo detiene (administración).
import { withRoute } from '@/lib/auth/guard';
import { isUuid } from '@/lib/http/uuid';
import {
  analysisError,
  readLossAnalysisRun,
  stopLossAnalysis,
} from '@/lib/reports/loss-analysis';

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const PERMISSIONS = [
  'reports.read',
  'pipeline.read',
  'conversations.read',
] as const;

type Context = { params: Promise<{ id: string }> };

export const GET = withRoute(
  { minRole: 'supervisor', permissions: PERMISSIONS },
  async (ctx, _request, { params }: Context) => {
    const { id } = await params;
    if (!isUuid(id)) return analysisError('invalid_request');
    const view = await readLossAnalysisRun(ctx.accountId, id, true);
    if (!view) return analysisError('run_not_found');
    return Response.json(view, { headers: NO_STORE });
  }
);

export const DELETE = withRoute(
  { minRole: 'admin', permissions: PERMISSIONS },
  async (ctx, _request, { params }: Context) => {
    const { id } = await params;
    if (!isUuid(id)) return analysisError('invalid_request');
    // Parar uno ya terminado no cambia nada.
    if (!(await stopLossAnalysis(ctx.accountId, id)))
      return analysisError('run_not_found');
    const view = await readLossAnalysisRun(ctx.accountId, id, true);
    if (!view) return analysisError('run_not_found');
    return Response.json(view, { headers: NO_STORE });
  }
);
