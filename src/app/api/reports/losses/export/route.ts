// GET /api/reports/losses/export — los negocios perdidos del periodo, en CSV.
// Deja una fila en `audit_log` antes de que salga nada.
import { withRoute } from '@/lib/auth/guard';
import { hasAccountPermission } from '@/lib/auth/permissions-server';
import { recordAudit } from '@/lib/audit/record';
import { streamText } from '@/lib/export/stream';
import { log } from '@/lib/observability/log';
import {
  isTimeout,
  lossError,
  readLossFilter,
  readLossRequest,
} from '@/lib/reports/loss-http';
import { lossDealsCsv, readLossDeals } from '@/lib/reports/losses';

const MAX_ROWS = 10_000;

export const GET = withRoute(
  { minRole: 'viewer', permissions: ['reports.read', 'pipeline.read'] },
  async (ctx, request) => {
    const url = new URL(request.url);
    const parsed = await readLossRequest(ctx, url);
    if (!parsed.ok) return parsed.response;

    const filter = readLossFilter(url, parsed.scope);
    if (filter === 'invalid') return lossError('invalid_request');

    const { query, timeZone } = parsed;
    let total: number;
    try {
      ({ total } = await readLossDeals(
        ctx.accountId,
        query,
        filter,
        { limit: 1, offset: 0 },
        { contact: false, chat: false }
      ));
    } catch (error) {
      if (isTimeout(error)) return lossError('timeout');
      throw error;
    }
    // Primero el rastro: una exportación que nadie puede seguir no sale.
    await recordAudit(ctx, 'losses.exported', {
      rows: Math.min(total, MAX_ROWS),
    });

    const contact = await hasAccountPermission(ctx, 'contacts.read');
    const stream = streamText(
      lossDealsCsv(
        ctx.accountId,
        query,
        filter,
        { contact },
        timeZone,
        MAX_ROWS
      ),
      (cause) =>
        log.error('export.interrupted', {
          accountId: ctx.accountId,
          error: cause,
        })
    );
    const headers: Record<string, string> = {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="losses-${query.period.from}_${query.period.to}.csv"`,
      'Cache-Control': 'private, no-store',
    };
    if (total > MAX_ROWS) headers['X-Wacrm-Truncated'] = '1';
    return new Response(stream, { status: 200, headers });
  }
);
