// GET /api/reports/losses — el informe de pérdidas del periodo.
// Quien solo vende recibe únicamente lo suyo (4.4.2: `scope: 'own'`).
import { withRoute } from '@/lib/auth/guard';
import { isTimeout, lossError, readLossRequest } from '@/lib/reports/loss-http';
import { readLossReport } from '@/lib/reports/losses';

export const GET = withRoute(
  { minRole: 'viewer', permissions: ['reports.read', 'pipeline.read'] },
  async (ctx, request) => {
    const parsed = await readLossRequest(ctx, new URL(request.url));
    if (!parsed.ok) return parsed.response;
    try {
      const report = await readLossReport(
        ctx.accountId,
        parsed.query,
        parsed.scope
      );
      return Response.json(report, {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    } catch (error) {
      if (isTimeout(error)) return lossError('timeout');
      throw error;
    }
  }
);
