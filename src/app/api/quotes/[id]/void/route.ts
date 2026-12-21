import { withRoute } from '@/lib/auth/guard';
import { isUuid } from '@/lib/http/uuid';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { quoteDbErrorCode, quoteErrorResponse } from '@/lib/quotes/errors';
import { readQuote } from '@/lib/quotes/server';

type Params = { params: Promise<{ id: string }> };

export const POST = withRoute(
  {
    minRole: 'agent',
    permissions: ['conversations.read', 'conversations.write'],
  },
  async (ctx, request, { params }: Params) => {
    const { id } = await params;
    if (!isUuid(id)) return quoteErrorResponse('quote_not_found');

    const body = await request.json().catch(() => ({}));
    const reason =
      body && typeof body === 'object' && 'reason' in body
        ? (body as { reason?: unknown }).reason
        : undefined;
    if (
      reason !== undefined &&
      reason !== null &&
      (typeof reason !== 'string' || reason.length > 200)
    )
      return quoteErrorResponse('quote_invalid');

    const { error } = await supabaseAdmin().rpc('void_quote', {
      p_account: ctx.accountId,
      p_quote: id,
      p_user: ctx.userId,
      p_reason: (reason as string | null | undefined) ?? '',
    });
    if (error) {
      const code = quoteDbErrorCode(error);
      if (code) return quoteErrorResponse(code);
      throw error;
    }

    const found = await readQuote(ctx.accountId, id);
    if (!found) return quoteErrorResponse('quote_not_found');
    return Response.json({ quote: found.quote });
  }
);
