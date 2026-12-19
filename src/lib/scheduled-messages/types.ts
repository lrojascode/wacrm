export const SCHEDULED_REASONS = [
  'user',
  'customer_replied',
  'author_removed',
  'window_closed',
  'too_late',
  'meta_rejected',
  'unconfirmed',
  'whatsapp_not_configured',
  'unreachable',
  'internal',
] as const;
export type ScheduledReason = (typeof SCHEDULED_REASONS)[number];
export type ScheduledStatus =
  'pending' | 'sending' | 'sent' | 'cancelled' | 'failed';

/** Lo que ve la pantalla. Coincide con la interfaz `ScheduledMessage` de src/types/index.ts. */
export const SCHEDULED_COLUMNS =
  'id, conversation_id, created_by, content_text, scheduled_at, anchor_customer_at, cancel_on_reply, status, reason, attempts, finished_at, dismissed_at, created_at';

/** Fila reservada: además lleva account_id y lease_token. */
export interface ClaimedScheduledMessage {
  id: string;
  account_id: string;
  conversation_id: string;
  created_by: string | null;
  content_text: string;
  scheduled_at: string;
  anchor_customer_at: string;
  cancel_on_reply: boolean;
  attempts: number;
  lease_token: string;
}
