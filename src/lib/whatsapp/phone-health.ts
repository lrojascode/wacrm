/**
 * The number's health as Meta reports it. No server code here: the screens
 * import this file too.
 */

export type QualityRating = 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN';

export type MessagingLimit =
  { kind: 'tier'; perDay: number } | { kind: 'unlimited' };

export type PhoneHealth =
  /** The company has not set up WhatsApp. */
  | { state: 'not_connected' }
  /** `access`: the token is invalid or lacks permission. `meta`: no answer or a failure. */
  | { state: 'unavailable'; reason: 'access' | 'meta' }
  | {
      state: 'ok';
      displayPhoneNumber: string | null;
      quality: QualityRating;
      /** null: Meta does not say. It belongs to the whole portfolio, not to this number. */
      limit: MessagingLimit | null;
      /** `attention`: Meta does not report it as connected. */
      line: 'connected' | 'attention' | 'unknown';
      /** ISO 8601: when Meta said it. */
      checkedAt: string;
      /** The last request failed and this is the previous answer. */
      stale: boolean;
    };

export function parseQuality(value: unknown): QualityRating {
  return value === 'GREEN' || value === 'YELLOW' || value === 'RED'
    ? value
    : 'UNKNOWN';
}

export function parseMessagingLimit(value: unknown): MessagingLimit | null {
  if (typeof value !== 'string') return null;
  if (value === 'TIER_UNLIMITED') return { kind: 'unlimited' };
  const tier = /^TIER_(\d{1,6})(K?)$/.exec(value);
  if (!tier) return null;
  const perDay = Number(tier[1]) * (tier[2] ? 1000 : 1);
  return perDay > 0 ? { kind: 'tier', perDay } : null;
}

const ATTENTION = new Set([
  'DISCONNECTED',
  'PENDING',
  'FLAGGED',
  'RESTRICTED',
  'RATE_LIMITED',
]);

export function parseLine(
  value: unknown
): 'connected' | 'attention' | 'unknown' {
  if (value === 'CONNECTED') return 'connected';
  return typeof value === 'string' && ATTENTION.has(value)
    ? 'attention'
    : 'unknown';
}

export type CampaignWarning = 'line' | 'over_limit' | 'low_quality';

/** What is worth knowing before sending. It never prevents sending. */
export function campaignWarnings(
  health: PhoneHealth | null,
  recipients: number
): CampaignWarning[] {
  if (health?.state !== 'ok') return [];
  const warnings: CampaignWarning[] = [];
  if (health.line === 'attention') warnings.push('line');
  if (health.limit?.kind === 'tier' && recipients > health.limit.perDay)
    warnings.push('over_limit');
  if (health.quality === 'RED') warnings.push('low_quality');
  return warnings;
}
