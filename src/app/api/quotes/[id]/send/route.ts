import { NextResponse } from 'next/server';
import { withRoute } from '@/lib/auth/guard';
import { hasAccountPermission } from '@/lib/auth/permissions-server';
import { setQuoting } from '@/lib/deals/transitions';
import { isUuid } from '@/lib/http/uuid';
import { log } from '@/lib/observability/log';
import {
  checkRateLimit,
  RATE_LIMITS,
  rateLimitResponse,
} from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { fallbackCaption } from '@/lib/quotes/caption';
import { quoteDbErrorCode, quoteErrorResponse } from '@/lib/quotes/errors';
import { readQuote } from '@/lib/quotes/server';
import { publicQuoteUrl, quoteFilename } from '@/lib/quotes/storage';
import {
  sendMessageToConversation,
  SendMessageError,
  type SendMessageResult,
} from '@/lib/whatsapp/send-message';
import {
  findReplay,
  hashRequest,
  readIdempotencyKey,
  type StoredResponse,
} from '@/lib/whatsapp/send-message-request';
import { describeError } from '@/lib/whatsapp/webhook-processing-log';

export const maxDuration = 60;

type Params = { params: Promise<{ id: string }> };

const WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_CAPTION = 1024;

function sendErrorResponse(err: SendMessageError) {
  // El primer intento sigue en marcha: nadie sabe todavía cómo acaba.
  const status = err.code === 'idempotency_in_progress' ? 504 : err.status;
  return NextResponse.json({ error: err.message, code: err.code }, { status });
}

export const POST = withRoute(
  {
    minRole: 'agent',
    permissions: ['conversations.read', 'conversations.write'],
  },
  async (ctx, request, { params }: Params) => {
    const limit = checkRateLimit(`send:${ctx.userId}`, RATE_LIMITS.send);
    if (!limit.success) return rateLimitResponse(limit);

    const { id } = await params;
    if (!isUuid(id)) return quoteErrorResponse('quote_not_found');

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return quoteErrorResponse('quote_invalid');
    const { caption, idempotency_key: bodyKey } = body as Record<
      string,
      unknown
    >;
    if (typeof caption !== 'string' || caption.length > MAX_CAPTION)
      return quoteErrorResponse('quote_invalid');
    if (typeof bodyKey !== 'string' && !request.headers.get('idempotency-key'))
      return quoteErrorResponse('quote_invalid');

    const found = await readQuote(ctx.accountId, id);
    if (!found) return quoteErrorResponse('quote_not_found');
    const { quote } = found;
    if (!['issued', 'sent', 'accepted'].includes(quote.status))
      return quoteErrorResponse('quote_not_sendable');
    if (!quote.conversation_id)
      return quoteErrorResponse('quote_no_conversation');
    if (!quote.file_path) return quoteErrorResponse('quote_file_missing');

    // Ventana de 24 h: se comprueba aquí, no solo en el navegador.
    const db = supabaseAdmin();
    const { data: conversation } = await db
      .from('conversations')
      .select('id')
      .eq('id', quote.conversation_id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (!conversation) return quoteErrorResponse('quote_no_conversation');
    const { data: lastCustomer, error: windowError } = await db
      .from('messages')
      .select('created_at')
      .eq('conversation_id', conversation.id)
      .eq('sender_type', 'customer')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (windowError) throw windowError;
    const lastAt = lastCustomer?.created_at
      ? Date.parse(lastCustomer.created_at)
      : NaN;
    if (!Number.isFinite(lastAt) || Date.now() - lastAt >= WINDOW_MS)
      return quoteErrorResponse('quote_window_closed');

    try {
      const identity = {
        scope: 'quote.send',
        key: readIdempotencyKey(request, bodyKey),
        hash: null as string | null,
      };
      identity.hash = hashRequest({ quote: id, caption, user: ctx.userId });
      const replay = await findReplay(ctx.accountId, identity);

      const messageType = quote.file_format === 'pdf' ? 'document' : 'image';
      const filename = quoteFilename(quote);
      const contentText = caption.trim() || fallbackCaption(quote);
      const mediaUrl = publicQuoteUrl(quote.file_path);

      const respond = (result: SendMessageResult): StoredResponse => ({
        status: 200,
        body: {
          success: true,
          quote_id: id,
          message: {
            id: result.messageId,
            conversation_id: quote.conversation_id,
            sender_type: 'agent',
            sender_id: ctx.userId,
            content_type: messageType,
            content_text: contentText,
            media_url: mediaUrl,
            status: 'sent',
            created_at: result.createdAt,
          },
          whatsapp_message_id: result.whatsappMessageId,
        },
      });

      const canMoveDeals = () =>
        hasAccountPermission(ctx, 'pipeline.write').catch(() => false);

      let answer: StoredResponse;
      if (replay) {
        answer = replay;
      } else {
        const result = await sendMessageToConversation(
          ctx.supabase,
          ctx.accountId,
          {
            conversationId: quote.conversation_id,
            messageType,
            contentText,
            mediaUrl,
            filename,
            senderId: ctx.userId,
            request: { ...identity, respond },
          },
          db
        );

        // «Cotizando»: solo en el primer envío, no en una repetición, y si
        // quien envía puede mover negocios. Si falla, el envío ya salió.
        if (
          !result.replay &&
          quote.status === 'issued' &&
          quote.contact_id &&
          (await canMoveDeals())
        ) {
          try {
            const { data: deals } = await db
              .from('deals')
              .select('id, status')
              .eq('account_id', ctx.accountId)
              .eq('contact_id', quote.contact_id)
              .order('updated_at', { ascending: false, nullsFirst: false })
              .order('id', { ascending: false })
              .limit(20);
            const open = (deals ?? []).find(
              (deal) => (deal.status ?? 'open') === 'open'
            );
            await setQuoting(
              { accountId: ctx.accountId, userId: ctx.userId },
              {
                contactId: quote.contact_id,
                expectedDealId: open?.id ?? null,
                conversationId: quote.conversation_id,
              }
            );
          } catch (error) {
            log.warn('quote.quoting_not_set', { quoteId: id, error });
          }
        }

        answer = result.replay ?? respond(result);
      }

      if (answer.status === 200) {
        const messageId = (answer.body as { message?: { id?: string } })
          ?.message?.id;
        if (messageId) {
          const { error } = await db.rpc('mark_quote_sent', {
            p_account: ctx.accountId,
            p_quote: id,
            p_user: ctx.userId,
            p_message: messageId,
          });
          if (error) {
            // El cliente ya tiene el mensaje: se responde 200 igual.
            const code = quoteDbErrorCode(error);
            log.error('quote.sent_not_recorded', {
              quoteId: id,
              error: code ?? describeError(error),
            });
          } else if (await canMoveDeals()) {
            // El negocio abierto toma el total de lo último que se cotizó.
            const { error: dealError } = await db.rpc('sync_quoted_deal', {
              p_account: ctx.accountId,
              p_quote: id,
            });
            if (dealError)
              log.warn('quote.deal_value_not_set', {
                quoteId: id,
                error: describeError(dealError),
              });
          }
        }
      }
      return NextResponse.json(answer.body, { status: answer.status });
    } catch (err) {
      if (err instanceof SendMessageError) return sendErrorResponse(err);
      throw err;
    }
  }
);
