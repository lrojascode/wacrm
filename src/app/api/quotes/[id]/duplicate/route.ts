import { withRoute } from '@/lib/auth/guard';
import { isUuid } from '@/lib/http/uuid';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { quoteDbErrorCode, quoteErrorResponse } from '@/lib/quotes/errors';
import { draftPayload, readQuote } from '@/lib/quotes/server';
import type { DraftInput, DraftLineInput } from '@/lib/quotes/validate';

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
    const requested =
      body && typeof body === 'object'
        ? (body as { conversation_id?: unknown }).conversation_id
        : undefined;
    if (requested !== undefined && requested !== null && !isUuid(requested))
      return quoteErrorResponse('quote_invalid');

    const found = await readQuote(ctx.accountId, id);
    if (!found) return quoteErrorResponse('quote_not_found');
    const { quote, lines } = found;
    if (!quote.contact_id) return quoteErrorResponse('quote_no_contact');

    // Las líneas de catálogo toman el precio de hoy (unit_price: null); las
    // libres conservan el suyo.
    let pending: DraftLineInput[] = lines.map((line) =>
      line.product_id
        ? {
            product_id: line.product_id,
            quantity: String(line.quantity),
            unit_price: null,
          }
        : {
            product_id: null,
            quantity: String(line.quantity),
            unit_price: String(line.unit_price),
            name: line.name,
            description: line.description ?? undefined,
            unit: line.unit,
          }
    );
    const input = (): DraftInput => ({
      contact_id: quote.contact_id ?? undefined,
      conversation_id:
        (requested as string | null | undefined) ?? quote.conversation_id,
      note: quote.note,
      discount_type: quote.discount_type,
      discount_value: String(quote.discount_value),
      validity_unit: quote.validity_unit,
      validity_amount: quote.validity_amount,
      lines: pending,
    });

    const db = supabaseAdmin();
    let dropped = 0;
    let droppedInactive = false;
    let droppedFree = false;
    for (;;) {
      const { data, error } = await db.rpc('save_quote_draft', {
        p_account: ctx.accountId,
        p_user: ctx.userId,
        p_quote: null,
        p_payload: draftPayload(input()),
      });
      if (!error) {
        const copy = await readQuote(ctx.accountId, data as string);
        if (!copy) return quoteErrorResponse('quote_not_found');
        return Response.json(
          { ...copy, dropped_lines: dropped },
          { status: 201 }
        );
      }
      const code = quoteDbErrorCode(error);
      if (code === 'quote_product_unavailable' && !droppedInactive) {
        droppedInactive = true;
        const ids = pending.flatMap((l) =>
          l.product_id ? [l.product_id] : []
        );
        const { data: active, error: activeError } = await db
          .from('products')
          .select('id')
          .eq('account_id', ctx.accountId)
          .eq('is_active', true)
          .in('id', ids);
        if (activeError) throw activeError;
        const ok = new Set((active ?? []).map((p) => p.id));
        const kept = pending.filter(
          (l) => !l.product_id || ok.has(l.product_id)
        );
        dropped += pending.length - kept.length;
        pending = kept;
        continue;
      }
      if (code === 'quote_price_locked' && !droppedFree) {
        droppedFree = true;
        const kept = pending.filter((l) => l.product_id);
        dropped += pending.length - kept.length;
        pending = kept;
        continue;
      }
      if (code) return quoteErrorResponse(code);
      throw error;
    }
  }
);
