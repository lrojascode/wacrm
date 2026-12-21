import { withRoute } from '@/lib/auth/guard';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { quoteDbErrorCode, quoteErrorResponse } from '@/lib/quotes/errors';
import { draftPayload, readQuote } from '@/lib/quotes/server';
import { parseDraftInput } from '@/lib/quotes/validate';

export const POST = withRoute(
  {
    minRole: 'agent',
    permissions: ['conversations.read', 'conversations.write'],
  },
  async (ctx, request) => {
    const parsed = parseDraftInput(await request.json().catch(() => null));
    if (!parsed.ok) return quoteErrorResponse(parsed.code);
    if (!parsed.value.contact_id) return quoteErrorResponse('quote_invalid');

    const { data, error } = await supabaseAdmin().rpc('save_quote_draft', {
      p_account: ctx.accountId,
      p_user: ctx.userId,
      p_quote: null,
      p_payload: draftPayload(parsed.value),
    });
    if (error) {
      const code = quoteDbErrorCode(error);
      if (code) return quoteErrorResponse(code);
      throw error;
    }

    const found = await readQuote(ctx.accountId, data as string);
    if (!found) return quoteErrorResponse('quote_not_found');
    return Response.json(found, { status: 201 });
  }
);
