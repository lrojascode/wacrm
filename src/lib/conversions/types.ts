import type { Database } from '@/types/database';

export type ConversionEventRow =
  Database['public']['Tables']['conversion_events']['Row'];
export type MetaSettingsRow =
  Database['public']['Tables']['meta_conversion_settings']['Row'];

export const CONVERSION_STATUSES = [
  'pending',
  'sending',
  'sent',
  'skipped',
  'cancelled',
  'failed',
  'unknown',
] as const;
export type ConversionStatus = (typeof CONVERSION_STATUSES)[number];

export const CONVERSION_EVENTS = ['Purchase', 'QualifiedLead'] as const;
export type ConversionEventName = (typeof CONVERSION_EVENTS)[number];

/** Motivos por los que una regla decide no enviar. */
export type SkipReason =
  | 'no_contact'
  | 'no_ad'
  | 'outside_window'
  | 'ad_without_click_id'
  | 'invalid_amount'
  | 'after_purchase'
  | 'deal_deleted'
  | 'reopened'
  | 'already_sent'
  | 'disabled'
  | 'qualified_lead_disabled';
/** Motivos por los que se quiso enviar y no se pudo. */
export type FailReason =
  | 'not_configured'
  | 'token_invalid'
  | 'permission_denied'
  | 'rejected'
  | 'retries_exhausted'
  | 'expired';

export const CONVERSION_REASONS = [
  'no_contact',
  'no_ad',
  'outside_window',
  'ad_without_click_id',
  'invalid_amount',
  'after_purchase',
  'deal_deleted',
  'reopened',
  'already_sent',
  'disabled',
  'qualified_lead_disabled',
  'undone',
  'not_configured',
  'token_invalid',
  'permission_denied',
  'rejected',
  'retries_exhausted',
  'expired',
  'no_response',
] as const;
export type ConversionReason = (typeof CONVERSION_REASONS)[number];
