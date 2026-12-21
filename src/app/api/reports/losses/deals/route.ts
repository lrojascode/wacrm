// GET /api/reports/losses/deals — los negocios perdidos detrás de una cifra.
// El contacto y el chat solo viajan a quien tiene el permiso de cada uno.
import { withRoute } from '@/lib/auth/guard';
import { hasAccountPermission } from '@/lib/auth/permissions-server';
import {
  isTimeout,
  lossError,
  readLossFilter,
  readLossRequest,
} from '@/lib/reports/loss-http';
import { readLossDeals } from '@/lib/reports/losses';

/** Entero entre `min` y `max`; ausente, `fallback`; si no, `null`. */
function integer(
  value: string | null,
  fallback: number,
  min: number,
  max: number
): number | null {
  if (value === null) return fallback;
  if (!/^-?\d+$/.test(value)) return null;
  const number = Number(value);
  return number >= min && number <= max ? number : null;
}

export const GET = withRoute(
  { minRole: 'viewer', permissions: ['reports.read', 'pipeline.read'] },
  async (ctx, request) => {
    const url = new URL(request.url);
    const parsed = await readLossRequest(ctx, url);
    if (!parsed.ok) return parsed.response;

    const filter = readLossFilter(url, parsed.scope);
    const limit = integer(url.searchParams.get('limit'), 50, 1, 100);
    const offset = integer(url.searchParams.get('offset'), 0, 0, 10_000);
    if (filter === 'invalid' || limit === null || offset === null) {
      return lossError('invalid_request');
    }

    const see = {
      contact: await hasAccountPermission(ctx, 'contacts.read'),
      chat: await hasAccountPermission(ctx, 'conversations.read'),
    };
    try {
      const page = await readLossDeals(
        ctx.accountId,
        parsed.query,
        filter,
        { limit, offset },
        see
      );
      return Response.json(page, {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    } catch (error) {
      if (isTimeout(error)) return lossError('timeout');
      throw error;
    }
  }
);
