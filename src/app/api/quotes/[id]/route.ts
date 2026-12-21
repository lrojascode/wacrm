import { withRoute } from '@/lib/auth/guard';
import { isUuid } from '@/lib/http/uuid';
import { supabaseAdminTyped } from '@/lib/supabase/admin';
import { quoteDbErrorCode, quoteErrorResponse } from '@/lib/quotes/errors';
import { draftPayload, readQuote } from '@/lib/quotes/server';
import { parseDraftInput } from '@/lib/quotes/validate';

type Params = { params: Promise<{ id: string }> };

const access = {
  minRole: 'agent',
  permissions: ['conversations.read', 'conversations.write'],
} as const;

export const PUT = withRoute(
  access,
  async (ctx, request, { params }: Params) => {
    const { id } = await params;
    if (!isUuid(id)) return quoteErrorResponse('quote_not_found');

    const parsed = parseDraftInput(await request.json().catch(() => null));
    if (!parsed.ok) return quoteErrorResponse(parsed.code);
    // El contacto de una cotización no cambia.
    const { contact_id: _ignored, ...input } = parsed.value;

    const { error } = await supabaseAdminTyped().rpc('save_quote_draft', {
      p_account: ctx.accountId,
      p_user: ctx.userId,
      p_quote: id,
      p_payload: draftPayload(input),
    });
    if (error) {
      const code = quoteDbErrorCode(error);
      if (code) return quoteErrorResponse(code);
      throw error;
    }

    const found = await readQuote(ctx.accountId, id);
    if (!found) return quoteErrorResponse('quote_not_found');
    return Response.json(found);
  }
);

export const DELETE = withRoute(
  access,
  async (ctx, _request, { params }: Params) => {
    const { id } = await params;
    if (!isUuid(id)) return quoteErrorResponse('quote_not_found');

    const db = supabaseAdminTyped();
    const { data, error } = await db
      .from('quotes')
      .delete()
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .eq('status', 'draft')
      .is('number', null)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (data) return Response.json({ ok: true });

    const { data: existing, error: lookupError } = await db
      .from('quotes')
      .select('id')
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (lookupError) throw lookupError;
    return quoteErrorResponse(existing ? 'quote_locked' : 'quote_not_found');
  }
);
