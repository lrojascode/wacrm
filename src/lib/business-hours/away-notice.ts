import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { sendTextMessage } from '@/lib/whatsapp/meta-api';
import {
  persistBotMessage,
  resolveEngineRecipient,
  sendFailureKind,
  sendWithPhoneVariants,
} from '@/lib/whatsapp/send-message-common';
import {
  describeOpening,
  greetingName,
  renderAwayMessage,
} from './away-message';
import { businessStatus } from './schedule';
import { loadBusinessHours } from './settings';

export interface AwayNoticeInput {
  accountId: string;
  conversationId: string;
  contactId: string;
  wamid: string;
  messageType: string;
  messageAt: Date;
  canReply: boolean;
  flowConsumed: boolean;
  now?: Date;
}

const DAY_MS = 24 * 60 * 60_000;
const MAX_AGE_MS = 23 * 60 * 60_000;
const SKIPPED = new Set(['unsupported', 'unknown', 'system', 'reaction']);
const CLAIM_SKIPS = [
  'invalid_period',
  'conversation_not_found',
  'already_notified',
  'agent_replied',
  'duplicate_message',
] as const;
type ClaimSkip = (typeof CLAIM_SKIPS)[number];
export type AwayNoticeOutcome =
  | ClaimSkip
  | 'sent'
  | 'cannot_reply'
  | 'not_a_customer_message'
  | 'too_old'
  | 'flow_answered'
  | 'not_configured'
  | 'disabled'
  | 'open'
  | 'ai_replied'
  | 'empty_message'
  | 'failed'
  | 'unconfirmed'
  | 'error';

export async function sendAwayNoticeIfClosed(
  input: AwayNoticeInput
): Promise<AwayNoticeOutcome> {
  const { accountId, conversationId, contactId, wamid } = input;
  const target = { accountId, conversationId, contactId };
  const context = { accountId, conversationId };
  const now = input.now ?? new Date();

  if (!input.canReply) return 'cannot_reply';
  if (SKIPPED.has(input.messageType)) return 'not_a_customer_message';
  if (input.flowConsumed) return 'flow_answered';
  if (now.getTime() - input.messageAt.getTime() > MAX_AGE_MS) return 'too_old';

  const skip = (code: AwayNoticeOutcome) => {
    log.event('away_notice.skipped', { ...context, code });
    return code;
  };
  try {
    const db = supabaseAdmin();
    const hours = await loadBusinessHours(db, accountId);
    if (!hours) return 'not_configured';
    if (!hours.awayEnabled) return 'disabled';
    const status = businessStatus(hours, now);
    if (status.open) return 'open';
    const ai = await db
      .from('ai_reply_dispatches')
      .select('outcome')
      .eq('account_id', accountId)
      .eq('conversation_id', conversationId)
      .eq('source_kind', 'message')
      .eq('source_id', wamid)
      .maybeSingle();
    if (ai.error) throw ai.error;
    if (ai.data?.outcome === 'replied') return skip('ai_replied');
    const since = status.closedSince ?? new Date(now.getTime() - DAY_MS);
    const until = status.opensAt ?? new Date(now.getTime() + DAY_MS);
    const claim = await db
      .rpc('claim_away_notice', {
        p_account: accountId,
        p_conversation: conversationId,
        p_contact: contactId,
        p_wamid: wamid,
        p_now: now.toISOString(),
        p_closed_since: since.toISOString(),
        p_closed_until: until.toISOString(),
      })
      .maybeSingle<{ notice_id: string | null; skipped: string | null }>();
    if (claim.error) throw claim.error;
    const noticeId = claim.data?.notice_id;
    if (!noticeId)
      return skip(
        CLAIM_SKIPS.find((code) => code === claim.data?.skipped) ?? 'error'
      );

    const finish = async (
      state: 'sent' | 'failed' | 'unconfirmed',
      errorCode: string | null,
      id?: string
    ) => {
      const { error } = await db
        .from('away_notices')
        .update({
          status: state,
          error_code: errorCode,
          whatsapp_message_id: id ?? null,
          finished_at: new Date().toISOString(),
        })
        .eq('account_id', accountId)
        .eq('id', noticeId)
        .eq('status', 'claimed');
      if (error) log.error('away_notice.not_recorded', { ...context, error });
    };

    let name = '';
    if (/\{\{\s*nombre\s*\}\}/i.test(hours.message)) {
      const contact = await db
        .from('contacts')
        .select('name')
        .eq('account_id', accountId)
        .eq('id', contactId)
        .maybeSingle();
      if (!contact.error) name = greetingName(contact.data?.name);
    }
    const text = renderAwayMessage(hours.message, {
      nombre: name,
      proxima_apertura: describeOpening(
        status.opensAt,
        now,
        hours.timeZone,
        process.env.NEXT_PUBLIC_APP_LOCALE || 'en'
      ),
    });
    if (!text) {
      await finish('failed', 'empty_message');
      return skip('empty_message');
    }

    let recipient;
    try {
      recipient = await resolveEngineRecipient(db, target);
    } catch {
      await finish('failed', 'not_ready');
      return skip('failed');
    }
    let id: string;
    try {
      id = await sendWithPhoneVariants(
        recipient.phone,
        (to) => sendTextMessage({ ...recipient.line, to, text }),
        { db, id: contactId, accountId }
      );
    } catch (error) {
      const kind = sendFailureKind(error);
      const outcome = kind === 'unknown' ? 'unconfirmed' : 'failed';
      await finish(outcome, kind);
      log.warn('away_notice.not_sent', { ...context, code: kind, error });
      return skip(outcome);
    }
    await finish('sent', null, id);
    try {
      await persistBotMessage(
        db,
        target,
        id,
        { content_type: 'text', content_text: text, away_notice: true },
        text
      );
    } catch (error) {
      log.error('away_notice.not_saved', { ...context, error });
    }
    log.event('away_notice.sent', context);
    return 'sent';
  } catch (error) {
    log.error('away_notice.failed', { ...context, error });
    return 'error';
  }
}
