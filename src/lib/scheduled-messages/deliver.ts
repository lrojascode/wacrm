import { canReply } from '@/lib/automations/can-reply';
import {
  canSendFreeText,
  MAX_LATE_MS,
  MAX_SEND_ATTEMPTS,
  retryDelayMs,
  sendDeadline,
} from '@/lib/inbox/schedule-window';
import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { sendMessageToConversation } from '@/lib/whatsapp/send-message';
import { SendMessageError } from '@/lib/whatsapp/send-message-error';
import { findReplay } from '@/lib/whatsapp/send-message-request';
import { lastCustomerMessageAt } from './store';
import type { ClaimedScheduledMessage, ScheduledReason } from './types';

export type DeliveryMode =
  { kind: 'scheduled' } | { kind: 'manual'; userId: string };
export type DeliveryOutcome =
  | { status: 'sent'; messageId: string }
  | { status: 'cancelled' | 'failed'; reason: ScheduledReason }
  | { status: 'retry' }
  | { status: 'lost' };

const FINAL_ERRORS: Record<string, ScheduledReason | undefined> = {
  send_unconfirmed: 'unconfirmed',
  whatsapp_not_configured: 'whatsapp_not_configured',
  bad_request: 'unreachable',
  not_found: 'internal',
};

export async function deliverScheduledMessage(
  row: ClaimedScheduledMessage,
  mode: DeliveryMode,
  now = Date.now()
): Promise<DeliveryOutcome> {
  const db = supabaseAdmin();
  const scheduled = mode.kind === 'scheduled';
  const fields = {
    accountId: row.account_id,
    conversationId: row.conversation_id,
    scheduledId: row.id,
  };
  const lost = { status: 'lost' } as const;
  const finish = async (
    outcome: string,
    extra: Record<string, unknown> = {}
  ) => {
    const { data, error } = await db.rpc('finish_scheduled_message', {
      p_id: row.id,
      p_token: row.lease_token,
      p_outcome: outcome,
      p_notify: scheduled,
      ...extra,
    });
    if (error) throw error;
    return data === true;
  };
  const terminal = async (
    status: 'failed' | 'cancelled',
    reason: ScheduledReason
  ) => {
    if (!(await finish(status, { p_reason: reason }))) return lost;
    log.warn('scheduled.not_sent', { ...fields, code: reason });
    return { status, reason };
  };
  let anchor: string | null = null;
  const retry = async (reason: ScheduledReason): Promise<DeliveryOutcome> => {
    if (!scheduled) {
      return (await finish('release')) ? { status: 'retry' } : lost;
    }
    const delay = retryDelayMs(row.attempts);
    if (
      !anchor ||
      delay === null ||
      now + delay > sendDeadline(Date.parse(row.scheduled_at), anchor)
    ) {
      return terminal('failed', reason);
    }
    if (!(await finish('retry', { p_retry_seconds: delay / 1000 })))
      return lost;
    log.warn('scheduled.retried', {
      ...fields,
      code: reason,
      attempts: row.attempts,
    });
    return { status: 'retry' };
  };

  const identity = { scope: 'scheduled.message', key: row.id, hash: null };
  const sent = async (messageId: string): Promise<DeliveryOutcome> => {
    if (!(await finish('sent', { p_message: messageId }))) return lost;
    log.event('scheduled.sent', fields);
    return { status: 'sent', messageId };
  };

  // Una reserva anterior puede haber enviado antes de que el proceso se detuviera.
  // Conservamos ese resultado aunque la ventana ya haya cerrado al recuperar la fila.
  if (row.attempts > 1) {
    let previous;
    try {
      previous = await findReplay(row.account_id, identity);
    } catch (error) {
      if (
        error instanceof SendMessageError &&
        error.code === 'send_unconfirmed'
      ) {
        return terminal('failed', 'unconfirmed');
      }
      // Si no se pudo comprobar el envío anterior, deja que caduque la reserva.
      throw error;
    }
    if (previous) {
      const body = previous.body as { message_id?: unknown } | null;
      return typeof body?.message_id === 'string'
        ? sent(body.message_id)
        : terminal('failed', 'unconfirmed');
    }
  }

  if (row.attempts > MAX_SEND_ATTEMPTS) return terminal('failed', 'internal');
  let authorAllowed: boolean;
  try {
    authorAllowed =
      !scheduled ||
      (row.created_by !== null &&
        (await canReply(db, row.account_id, row.created_by)));
    if (authorAllowed)
      anchor = await lastCustomerMessageAt(row.account_id, row.conversation_id);
  } catch (error) {
    // El ancla guardada permite reintentar una lectura temporalmente indisponible.
    anchor = row.anchor_customer_at;
    await retry('internal');
    throw error;
  }
  if (!authorAllowed) return terminal('cancelled', 'author_removed');
  if (
    scheduled &&
    row.cancel_on_reply &&
    anchor &&
    Date.parse(anchor) > Date.parse(row.anchor_customer_at)
  ) {
    return terminal('cancelled', 'customer_replied');
  }
  if (!canSendFreeText(anchor, now)) return terminal('failed', 'window_closed');
  if (scheduled && now > Date.parse(row.scheduled_at) + MAX_LATE_MS)
    return terminal('failed', 'too_late');

  let messageId: string;
  try {
    const result = await sendMessageToConversation(db, row.account_id, {
      conversationId: row.conversation_id,
      messageType: 'text',
      contentText: row.content_text,
      senderId: mode.kind === 'manual' ? mode.userId : row.created_by,
      request: {
        ...identity,
        respond: (sent) => ({
          status: 200,
          body: { message_id: sent.messageId },
        }),
      },
    });
    messageId = result.messageId;
  } catch (error) {
    if (error instanceof SendMessageError) {
      const reason = Object.hasOwn(FINAL_ERRORS, error.code)
        ? FINAL_ERRORS[error.code]
        : undefined;
      return reason
        ? terminal('failed', reason)
        : retry(error.code === 'meta_error' ? 'meta_rejected' : 'internal');
    }
    await retry('internal');
    throw error;
  }
  return sent(messageId);
}
