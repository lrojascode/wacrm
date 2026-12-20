import { log } from '@/lib/observability/log';
import { supabaseAdminTyped } from '@/lib/supabase/admin';
import type { Json } from '@/types/database';
import { decideConversion, type AdTouch } from '../eligibility';
import type { ConversionEventRow, FailReason, SkipReason } from '../types';
import { loadMetaSetup } from './credentials';
import { postMetaEvents } from './client';
import { classifyMetaResult, storableResponse } from './errors';
import { buildMetaEventsBody, maskForStorage } from './payload';

export type SendTally =
  'sent' | 'skipped' | 'retried' | 'failed' | 'unknown' | 'lost';

interface FinishArgs {
  outcome: 'sent' | 'skipped' | 'failed' | 'unknown' | 'retry';
  reason?: SkipReason | FailReason | 'no_response';
  detail?: string | null;
  attribution?: string | null;
  windowDays?: number | null;
  response?: Record<string, unknown> | null;
  httpStatus?: number | null;
  errorCode?: number | null;
  errorSubcode?: number | null;
  trace?: string | null;
}

const orUndefined = <T>(value: T | null | undefined) => value ?? undefined;

/** Anota cómo acabó el intento de una fila reservada. Un error de la base se lanza. */
async function finish(
  row: ConversionEventRow,
  args: FinishArgs
): Promise<SendTally> {
  if (!row.lease_token) throw new Error('Missing conversion lease');
  const { data, error } = await supabaseAdminTyped().rpc('conversion_finish', {
    p_id: row.id,
    p_token: row.lease_token,
    p_outcome: args.outcome,
    p_reason: orUndefined(args.reason),
    p_detail: orUndefined(args.detail),
    p_attribution: orUndefined(args.attribution),
    p_window_days: orUndefined(args.windowDays),
    p_response: orUndefined(args.response as Json | null | undefined),
    p_http_status: orUndefined(args.httpStatus),
    p_error_code: orUndefined(args.errorCode),
    p_error_subcode: orUndefined(args.errorSubcode),
    p_trace: orUndefined(args.trace),
  });
  if (error) throw error;
  switch (data as string | null) {
    case 'sent':
      return 'sent';
    case 'skipped':
      return 'skipped';
    case 'pending':
      return 'retried';
    case 'failed':
      return 'failed';
    case 'unknown':
      return 'unknown';
    default:
      return 'lost';
  }
}

/** Envía una fila ya reservada por `conversion_claim_due` y anota cómo acabó. */
export async function sendMetaConversion(
  row: ConversionEventRow
): Promise<SendTally> {
  const db = supabaseAdminTyped();
  const setup = await loadMetaSetup(row.account_id);
  const settings = setup.settings;
  if (!settings?.enabled) {
    return finish(row, { outcome: 'skipped', reason: 'disabled' });
  }
  if (row.event_name !== 'Purchase' && row.event_name !== 'QualifiedLead') {
    return finish(row, {
      outcome: 'failed',
      reason: 'rejected',
      detail: 'unknown event',
    });
  }
  const eventName = row.event_name;
  if (eventName === 'QualifiedLead' && !settings.qualified_lead_enabled) {
    return finish(row, {
      outcome: 'skipped',
      reason: 'qualified_lead_disabled',
    });
  }

  if (!row.deal_id) {
    return finish(row, { outcome: 'skipped', reason: 'deal_deleted' });
  }
  const { data: deal, error: dealError } = await db
    .from('deals')
    .select('id, contact_id')
    .eq('account_id', row.account_id)
    .eq('id', row.deal_id)
    .maybeSingle();
  if (dealError) throw dealError;
  if (!deal) return finish(row, { outcome: 'skipped', reason: 'deal_deleted' });

  let touches: AdTouch[] = [];
  if (deal.contact_id) {
    const { data, error } = await db
      .from('attribution_events')
      .select('id, ctwa_clid, occurred_at')
      .eq('account_id', row.account_id)
      .eq('contact_id', deal.contact_id)
      .eq('source', 'meta_ads')
      .lte('occurred_at', row.occurred_at)
      .order('occurred_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(50);
    if (error) throw error;
    touches = (data ?? []).map((t) => ({
      id: t.id,
      ctwaClid: t.ctwa_clid,
      occurredAt: t.occurred_at,
    }));
  }

  let purchaseRecorded = false;
  if (eventName === 'QualifiedLead') {
    const { count, error } = await db
      .from('conversion_events')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', row.account_id)
      .eq('destination', 'meta')
      .eq('event_id', `deal-${row.deal_id}-purchase`)
      .in('status', ['sending', 'sent', 'unknown']);
    if (error) throw error;
    purchaseRecorded = (count ?? 0) > 0;
  }

  const windowDays = settings.attribution_window_days;
  const decision = decideConversion({
    eventName,
    occurredAt: row.occurred_at,
    hasContact: Boolean(deal.contact_id),
    value: row.value === null ? null : Number(row.value),
    currency: row.currency,
    windowDays,
    touches,
    purchaseRecorded,
  });
  if (!decision.send) {
    return finish(row, {
      outcome: 'skipped',
      reason: decision.reason,
      attribution: decision.touchId,
      windowDays,
    });
  }
  // Va después de la decisión: una venta sin anuncio no molesta aunque el token esté mal.
  if (setup.problem || !setup.accessToken || !setup.wabaId) {
    return finish(row, {
      outcome: 'failed',
      reason: 'not_configured',
      detail: setup.problem ?? 'token_missing',
      attribution: decision.touch.id,
    });
  }
  if (Date.now() >= Date.parse(row.deadline_at)) {
    return finish(row, {
      outcome: 'failed',
      reason: 'expired',
      attribution: decision.touch.id,
    });
  }

  const body = buildMetaEventsBody({
    eventName,
    eventId: row.event_id,
    occurredAt: row.occurred_at,
    wabaId: setup.wabaId,
    ctwaClid: decision.touch.ctwaClid,
    value: row.value === null ? null : Number(row.value),
    currency: row.currency,
    testEventCode: settings.test_event_code,
  });

  // Marca de salida: desde aquí, si el proceso muere, la fila queda sin confirmar.
  if (!row.lease_token) throw new Error('Missing conversion lease');
  const { data: marked, error: markError } = await db.rpc(
    'conversion_mark_dispatched',
    {
      p_id: row.id,
      p_token: row.lease_token,
      p_attribution: decision.touch.id,
      p_request: maskForStorage(body) as Json,
      p_test: Boolean(settings.test_event_code),
      p_window_days: windowDays,
    }
  );
  if (markError) throw markError;
  if (!marked) return 'lost';

  const result = await postMetaEvents({
    datasetId: settings.dataset_id as string,
    accessToken: setup.accessToken,
    body,
  });
  const outcome = classifyMetaResult(result);
  const httpStatus = result.kind === 'response' ? result.status : null;
  const response =
    result.kind === 'response' ? storableResponse(result.body) : null;
  const ctx = { accountId: row.account_id };

  switch (outcome.outcome) {
    case 'sent': {
      const tally = await finish(row, {
        outcome: 'sent',
        response,
        httpStatus,
        trace: outcome.trace,
      });
      log.event('conversions.sent', { ...ctx, code: row.event_name });
      return tally;
    }
    case 'retry': {
      const tally = await finish(row, {
        outcome: 'retry',
        detail: outcome.detail,
        response,
        httpStatus,
        errorCode: outcome.code,
        errorSubcode: outcome.subcode,
        trace: outcome.trace,
      });
      log.warn('conversions.retried', { ...ctx, code: outcome.detail });
      return tally;
    }
    case 'failed': {
      const tally = await finish(row, {
        outcome: 'failed',
        reason: outcome.reason,
        detail: outcome.detail,
        response,
        httpStatus,
        errorCode: outcome.code,
        errorSubcode: outcome.subcode,
        trace: outcome.trace,
      });
      log.error('conversions.failed', { ...ctx, code: outcome.detail });
      return tally;
    }
    default: {
      const tally = await finish(row, {
        outcome: 'unknown',
        reason: 'no_response',
        detail: outcome.detail,
        httpStatus,
      });
      log.error('conversions.unknown', { ...ctx, code: outcome.detail });
      return tally;
    }
  }
}
