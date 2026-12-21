// PUT /api/reports/losses/analysis/settings — interruptor, análisis semanal y
// topes del análisis con IA (administración). Quién lo cambió queda en `audit_log`.
import { withRoute } from '@/lib/auth/guard';
import {
  analysisError,
  saveLossAnalysisSettings,
} from '@/lib/reports/loss-analysis';

const isInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= min &&
  value <= max;

export const PUT = withRoute(
  { minRole: 'admin', permissions: ['reports.read'] },
  async (ctx, request) => {
    const body: unknown = await request.json().catch(() => null);
    if (body === null || typeof body !== 'object' || Array.isArray(body))
      return analysisError('invalid_request');
    const { enabled, weekly_enabled, sample_size, token_budget } =
      body as Record<string, unknown>;
    if (
      typeof enabled !== 'boolean' ||
      typeof weekly_enabled !== 'boolean' ||
      !isInt(sample_size, 10, 200) ||
      !isInt(token_budget, 50_000, 2_000_000)
    )
      return analysisError('invalid_request');

    const saved = await saveLossAnalysisSettings(ctx.accountId, ctx.userId, {
      enabled,
      weekly_enabled,
      sample_size,
      token_budget,
    });
    return Response.json(saved, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }
);
