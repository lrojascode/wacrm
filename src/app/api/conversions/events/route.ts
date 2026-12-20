import { withRoute } from '@/lib/auth/guard';
import { buildPage, decodeCursor, keysetFilter } from '@/lib/api/v1/pagination';
import {
  CONVERSION_EVENTS,
  CONVERSION_STATUSES,
  type ConversionEventName,
  type ConversionLogItem,
  type ConversionStatus,
} from '@/lib/conversions/types';
import { supabaseAdminTyped } from '@/lib/supabase/admin';

// Registro de envíos de la empresa, del más nuevo al más antiguo. Solo el propietario.

const invalid = () =>
  Response.json({ error: 'Invalid filter', code: 'invalid' }, { status: 400 });

function pageSize(raw: string | null): number {
  if (raw === null || !/^\d+$/.test(raw)) return 50;
  const n = Number(raw);
  return n >= 1 && n <= 100 ? n : 50;
}

export const GET = withRoute({ minRole: 'owner' }, async (ctx, request) => {
  const params = new URL(request.url).searchParams;
  const status = params.get('status');
  const event = params.get('event');
  const rawCursor = params.get('cursor');
  if (
    status !== null &&
    !(CONVERSION_STATUSES as readonly string[]).includes(status)
  )
    return invalid();
  if (
    event !== null &&
    !(CONVERSION_EVENTS as readonly string[]).includes(event)
  )
    return invalid();
  const cursor = decodeCursor(rawCursor);
  if (rawCursor !== null && !cursor) return invalid();
  const limit = pageSize(params.get('limit'));

  let query = supabaseAdminTyped()
    .from('conversion_events')
    .select(
      `id, destination, event_name, status, reason, detail, value, currency, is_new_customer,
      occurred_at, created_at, sent_at, attempts, next_attempt_at, deadline_at, test_event, window_days,
      http_status, error_code, error_subcode, provider_trace, request_body, response_body, retried_at, deal_id,
      deal:deals(title), ad:attribution_events(headline, occurred_at)`
    )
    .eq('account_id', ctx.accountId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1);
  if (status) query = query.eq('status', status as ConversionStatus);
  if (event) query = query.eq('event_name', event as ConversionEventName);
  const after = keysetFilter(cursor);
  if (after) query = query.or(after);

  const { data, error } = await query;
  if (error) throw error;
  const { items, nextCursor } = buildPage(data ?? [], limit);
  const now = Date.now();
  const events = items.map(({ deal, ad, ...row }): ConversionLogItem => {
    const d = deal as { title: string | null } | null;
    const a = ad as { headline: string | null; occurred_at: string } | null;
    return {
      ...row,
      event_name: row.event_name as ConversionEventName,
      status: row.status as ConversionStatus,
      deal_title: d?.title ?? null,
      ad_headline: a?.headline ?? null,
      ad_occurred_at: a?.occurred_at ?? null,
      can_retry:
        (row.status === 'failed' || row.status === 'unknown') &&
        Date.parse(row.deadline_at) > now,
    };
  });
  return Response.json({ events, next_cursor: nextCursor });
});
