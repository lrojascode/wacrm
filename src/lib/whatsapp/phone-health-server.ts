import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { decrypt } from './encryption';
import { fetchPhoneHealth } from './meta-api';
import { MetaApiError } from './meta-api-request';
import {
  parseLine,
  parseMessagingLimit,
  parseQuality,
  type PhoneHealth,
} from './phone-health';

const FRESH_MS = 5 * 60_000;
const RETRY_MS = 60_000;
/** Older than this, a previous answer no longer helps. */
const KEEP_MS = 24 * 60 * 60_000;
const MAX_ENTRIES = 500;
/** Expired token or missing permission. */
const ACCESS_CODES = new Set([10, 190, 200]);

type Good = Extract<PhoneHealth, { state: 'ok' }>;
interface Entry {
  value: PhoneHealth;
  until: number;
  good: Good | null;
}

const entries = new Map<string, Entry>();
const pending = new Map<string, Promise<PhoneHealth>>();

/** The map never holds more than MAX_ENTRIES: expired ones leave first, then the oldest. */
function remember(key: string, entry: Entry) {
  entries.delete(key);
  if (entries.size >= MAX_ENTRIES) {
    const now = Date.now();
    for (const [old, { until }] of entries)
      if (until <= now) entries.delete(old);
    for (const old of entries.keys()) {
      if (entries.size < MAX_ENTRIES) break;
      entries.delete(old);
    }
  }
  entries.set(key, entry);
}

async function ask(
  key: string,
  accountId: string,
  phoneNumberId: string,
  encryptedToken: string
): Promise<PhoneHealth> {
  const previous = entries.get(key)?.good ?? null;
  let value: PhoneHealth;
  let good = previous;
  try {
    let accessToken: string | null = null;
    try {
      accessToken = decrypt(encryptedToken);
    } catch {
      log.warn('whatsapp.health_failed', { accountId, code: 'decrypt' });
    }
    if (accessToken === null) {
      value = { state: 'unavailable', reason: 'access' };
    } else {
      const answer = await fetchPhoneHealth({ phoneNumberId, accessToken });
      good = {
        state: 'ok',
        displayPhoneNumber: answer.display_phone_number ?? null,
        quality: parseQuality(answer.quality_rating),
        limit: parseMessagingLimit(
          answer.whatsapp_business_manager_messaging_limit
        ),
        line: parseLine(answer.status),
        checkedAt: new Date().toISOString(),
        stale: false,
      };
      value = good;
    }
  } catch (error) {
    const code = error instanceof MetaApiError ? error.code : undefined;
    log.warn('whatsapp.health_failed', {
      accountId,
      code: code ?? 'no_answer',
    });
    if (code !== undefined && ACCESS_CODES.has(code))
      value = { state: 'unavailable', reason: 'access' };
    else if (previous && Date.now() - Date.parse(previous.checkedAt) < KEEP_MS)
      value = { ...previous, stale: true };
    else value = { state: 'unavailable', reason: 'meta' };
  }
  const fresh = value.state === 'ok' && !value.stale;
  remember(key, {
    value,
    good,
    until: Date.now() + (fresh ? FRESH_MS : RETRY_MS),
  });
  return value;
}

/**
 * The health of the company's number. Cached in this process, with a single
 * request to Meta at a time per company and number.
 */
export async function getPhoneHealth(accountId: string): Promise<PhoneHealth> {
  const { data, error } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('phone_number_id, access_token')
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw error;
  if (!data?.phone_number_id || !data.access_token)
    return { state: 'not_connected' };

  // With the number in the key, changing it does not show the previous one's data.
  const key = `${accountId}:${data.phone_number_id}`;
  const entry = entries.get(key);
  if (entry && entry.until > Date.now()) return entry.value;
  const running = pending.get(key);
  if (running) return running;
  // Whoever gets this promise awaits it, so a rejection is never left unhandled.
  const request = ask(
    key,
    accountId,
    data.phone_number_id,
    data.access_token
  ).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

/** Test-only. */
export function __resetPhoneHealthForTests() {
  entries.clear();
  pending.clear();
}
