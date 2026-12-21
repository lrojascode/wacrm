import { withRoute } from '@/lib/auth/guard';
import { isUuid } from '@/lib/http/uuid';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { quoteDbErrorCode, quoteErrorResponse } from '@/lib/quotes/errors';
import { readQuote } from '@/lib/quotes/server';

type Params = { params: Promise<{ id: string }> };

const ACCESS = {
  minRole: 'agent',
  permissions: ['conversations.read', 'conversations.write', 'pipeline.write'],
} as const;

/** Marca la cotización como aceptada y pone su importe en el negocio abierto del contacto. */
export const POST = withRoute(
  ACCESS,
  async (ctx, _request, { params }: Params) => {
    const { id } = await params;
    if (!isUuid(id)) return quoteErrorResponse('quote_not_found');

    const db = supabaseAdmin();
    const { data: deal, error } = await db.rpc('accept_quote', {
      p_account: ctx.accountId,
      p_quote: id,
      p_user: ctx.userId,
    });
    if (error) {
      const code = quoteDbErrorCode(error);
      if (code) return quoteErrorResponse(code);
      throw error;
    }

    // El negocio sale de una cotización de esta empresa, ya comprobada arriba.
    const dealId =
      deal && typeof deal === 'object' && !Array.isArray(deal)
        ? (deal as { deal_id?: string | null }).deal_id
        : null;
    let productsNote: string | null = null;
    if (dealId) {
      const { data: note, error: noteError } = await db.rpc(
        'quote_products_note',
        { p_deal: dealId }
      );
      if (noteError) throw noteError;
      productsNote = typeof note === 'string' && note ? note : null;
    }

    const found = await readQuote(ctx.accountId, id);
    if (!found) return quoteErrorResponse('quote_not_found');
    return Response.json({
      quote: found.quote,
      deal,
      products_note: productsNote,
    });
  }
);

/** Deshace la aceptación: la cotización vuelve a «Enviada» y el negocio a lo que corresponde. */
export const DELETE = withRoute(
  ACCESS,
  async (ctx, _request, { params }: Params) => {
    const { id } = await params;
    if (!isUuid(id)) return quoteErrorResponse('quote_not_found');

    const { error } = await supabaseAdmin().rpc('unaccept_quote', {
      p_account: ctx.accountId,
      p_quote: id,
      p_user: ctx.userId,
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
