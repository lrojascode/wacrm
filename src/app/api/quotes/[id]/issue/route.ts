import { withRoute } from '@/lib/auth/guard';
import { isUuid } from '@/lib/http/uuid';
import {
  checkRateLimit,
  RATE_LIMITS,
  rateLimitResponse,
} from '@/lib/rate-limit';
import { supabaseAdminTyped } from '@/lib/supabase/admin';
import { buildQuoteDocument } from '@/lib/quotes/document';
import { quoteDbErrorCode, quoteErrorResponse } from '@/lib/quotes/errors';
import { generateQuoteFile, QuoteRenderError } from '@/lib/quotes/generate';
import {
  loadLogo,
  publicQuoteUrl,
  removeQuoteFile,
  uploadQuoteFile,
} from '@/lib/quotes/storage';
import type { Quote, QuoteLine } from '@/lib/quotes/types';
import { MAX_IMAGE_LINES } from '@/lib/quotes/limits';
import { parseIssueNames } from '@/lib/quotes/validate';

export const maxDuration = 60;

type Params = { params: Promise<{ id: string }> };

export const POST = withRoute(
  {
    minRole: 'agent',
    permissions: ['conversations.read', 'conversations.write'],
  },
  async (ctx, request, { params }: Params) => {
    const byUser = checkRateLimit(
      `quote-issue:${ctx.userId}`,
      RATE_LIMITS.quoteIssue
    );
    if (!byUser.success) return rateLimitResponse(byUser);
    const byAccount = checkRateLimit(
      `quote-issue-account:${ctx.accountId}`,
      RATE_LIMITS.quoteIssueAccount
    );
    if (!byAccount.success) return rateLimitResponse(byAccount);

    const { id } = await params;
    if (!isUuid(id)) return quoteErrorResponse('quote_not_found');

    // Cliente y asesor escritos en el cotizador. Sin cuerpo (regenerar al
    // cambiar la vigencia) se quedan los que ya tenía.
    const text = await request.text().catch(() => '');
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        return quoteErrorResponse('quote_invalid_name');
      }
    }
    const names = parseIssueNames(body);
    if (!names.ok) return quoteErrorResponse('quote_invalid_name');

    const db = supabaseAdminTyped();
    const { format, ...nameFields } = names.value;
    if (Object.keys(nameFields).length > 0) {
      const { data: named, error: nameError } = await db
        .from('quotes')
        .update({
          ...('customer_name' in nameFields
            ? { customer_name_input: nameFields.customer_name }
            : {}),
          ...('seller_name' in nameFields
            ? { seller_name: nameFields.seller_name }
            : {}),
        })
        .eq('id', id)
        .eq('account_id', ctx.accountId)
        .in('status', ['draft', 'issued'])
        .select('created_by')
        .maybeSingle();
      if (nameError) throw nameError;
      // Quien firma su propia cotización deja guardado su nombre de asesor.
      const seller = nameFields.seller_name;
      if (named && seller && named.created_by === ctx.userId) {
        const { error: sellerError } = await db.from('quote_sellers').upsert(
          {
            account_id: ctx.accountId,
            user_id: ctx.userId,
            name: seller,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'account_id,user_id' }
        );
        if (sellerError) throw sellerError;
      }
    }

    const locale = process.env.NEXT_PUBLIC_APP_LOCALE || 'en';
    const { data: prepared, error } = await db.rpc('prepare_quote', {
      p_account: ctx.accountId,
      p_quote: id,
      p_locale: locale,
    });
    if (error) {
      const code = quoteDbErrorCode(error);
      if (code) return quoteErrorResponse(code);
      throw error;
    }
    const { data: rows, error: linesError } = await db
      .from('quote_lines')
      .select('*')
      .eq('quote_id', id)
      .eq('account_id', ctx.accountId)
      .order('position');
    if (linesError) throw linesError;
    const lines = (rows ?? []) as unknown as QuoteLine[];
    // El formato elegido en el cotizador manda sobre el de Ajustes, salvo que
    // haya más líneas de las que caben en una imagen.
    const quote: Quote =
      format && lines.length <= MAX_IMAGE_LINES
        ? { ...(prepared as unknown as Quote), file_format: format }
        : (prepared as unknown as Quote);

    const logo = await loadLogo(
      ctx.accountId,
      quote.doc_settings.logo_url ?? null
    );
    const doc = buildQuoteDocument(quote, lines, logo);

    let file;
    try {
      // La cotización queda en borrador con su número: reintentar lo reutiliza.
      file = await generateQuoteFile(doc);
    } catch (err) {
      if (err instanceof QuoteRenderError) return quoteErrorResponse(err.code);
      throw err;
    }

    const path = await uploadQuoteFile(ctx.accountId, quote, file);

    const { data: updated, error: updateError } = await db
      .from('quotes')
      .update({
        status: 'issued',
        file_path: path,
        file_format: file.format,
        file_bytes: file.bytes.length,
        file_pages: file.pages,
        file_generated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .eq('revision', quote.revision)
      .eq('status', 'draft')
      .select()
      .maybeSingle();
    if (updateError) {
      await removeQuoteFile(path);
      throw updateError;
    }
    if (!updated) {
      // Alguien la editó mientras se generaba: el archivo recién subido sobra.
      await removeQuoteFile(path);
      return quoteErrorResponse('quote_changed');
    }

    return Response.json({
      quote: updated,
      lines,
      file_url: publicQuoteUrl(path),
      replaced_chars: doc.replacedChars,
    });
  }
);
