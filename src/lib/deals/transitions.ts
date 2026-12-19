import { currencyCode } from '@/lib/currency';
import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type { Database } from '@/types/database';
import {
  onDealWon,
  onDealCloseUndone,
  onDealQuoting,
  onDealReopened,
} from './hooks';
import type { DealSource } from './hooks';

export type DealErrorCode =
  | 'invalid_request'
  | 'invalid_value'
  | 'contact_not_found'
  | 'deal_not_found'
  | 'transition_not_found'
  | 'reason_not_found'
  | 'stage_invalid'
  | 'deal_changed'
  | 'state_changed'
  | 'undo_expired'
  | 'recent_sale'
  | 'no_pipeline'
  | 'no_stage'
  | 'quoting_stage_missing'
  | 'no_open_stage';

export const DEAL_ERROR_STATUS: Record<DealErrorCode, number> = {
  invalid_request: 400,
  invalid_value: 400,
  contact_not_found: 404,
  deal_not_found: 404,
  transition_not_found: 404,
  reason_not_found: 422,
  stage_invalid: 422,
  deal_changed: 409,
  state_changed: 409,
  undo_expired: 409,
  recent_sale: 409,
  no_pipeline: 409,
  no_stage: 409,
  quoting_stage_missing: 409,
  no_open_stage: 409,
};

/** Segundos que la interfaz ofrece Deshacer. El servidor acepta 15. */
export const UNDO_SECONDS = 10;

export interface Actor {
  accountId: string;
  userId: string | null;
}
/** Fila de `deals` tal como la devuelve la base. */
export type DealRow = Database['public']['Tables']['deals']['Row'];

export interface DealFailure {
  ok: false;
  error: DealErrorCode;
  /** Solo con `recent_sale`. */
  recent?: {
    deal_id: string;
    value: number;
    currency: string | null;
    closed_at: string;
  };
}
export interface CloseSuccess {
  ok: true;
  replayed: boolean;
  transition_id: string;
  action: 'won' | 'lost' | 'reopen';
  created: boolean;
  undo_until: string | null;
  undone: boolean;
  is_new_customer: boolean | null;
  /** Estado del negocio antes de esta operación; nulo si lo creó ella. */
  previous_status: string | null;
  deal: DealRow | null;
}
export interface QuotingSuccess {
  ok: true;
  created: boolean;
  changed: boolean;
  deal: DealRow;
}

export type Target =
  | { dealId: string }
  | {
      contactId: string;
      expectedDealId: string | null;
      conversationId?: string | null;
    };

type RpcName = 'deal_set_quoting' | 'deal_close' | 'deal_undo' | 'deal_reopen';
interface CloseInput {
  requestId: string;
  source: DealSource;
}

async function operation<T>(
  name: RpcName,
  actor: Actor,
  args: Record<string, unknown>
): Promise<T> {
  const { data, error } = await supabaseAdmin().rpc(name, {
    p_account: actor.accountId,
    p_actor: actor.userId,
    ...args,
  });
  if (error) throw error;
  if (!data || typeof data.ok !== 'boolean')
    throw new Error('Missing deal result');
  if (data.error === 'recent_sale') {
    const recent = data.recent ?? {
      deal_id: data.deal_id,
      value: data.value,
      currency: data.currency,
      closed_at: data.closed_at,
    };
    return { ok: false, error: 'recent_sale', recent } as T;
  }
  return data as T;
}

async function notify(hook: string, run: () => Promise<void>) {
  try {
    await run();
  } catch (error) {
    log.error('deal.hook_failed', { hook, error });
  }
}

function sqlTarget(target: Target) {
  return 'dealId' in target
    ? { p_deal: target.dealId }
    : {
        p_contact: target.contactId,
        p_expected_deal: target.expectedDealId,
        p_conversation: target.conversationId,
      };
}

export async function setQuoting(
  actor: Actor,
  input: Extract<Target, { contactId: string }>
) {
  const result = await operation<QuotingSuccess | DealFailure>(
    'deal_set_quoting',
    actor,
    sqlTarget(input)
  );
  if (result.ok && result.changed) {
    await notify('onDealQuoting', () =>
      onDealQuoting({
        accountId: actor.accountId,
        actorUserId: actor.userId,
        dealId: result.deal.id,
        contactId: input.contactId,
        created: result.created,
      })
    );
  }
  return result;
}

export async function closeDealAsWon(
  actor: Actor,
  input: Target &
    CloseInput & {
      value: string;
      productsNote?: string | null;
      allowRecent?: boolean;
    }
) {
  const result = await operation<CloseSuccess | DealFailure>(
    'deal_close',
    actor,
    {
      ...sqlTarget(input),
      p_request: input.requestId,
      p_source: input.source,
      p_action: 'won',
      p_value: input.value,
      p_products: input.productsNote,
      p_allow_recent: input.allowRecent,
    }
  );
  if (
    result.ok &&
    !result.replayed &&
    result.deal &&
    result.undo_until &&
    result.deal.closed_at
  ) {
    const deal = result.deal;
    const undoUntil = result.undo_until;
    const closedAt = deal.closed_at;
    if (closedAt)
      await notify('onDealWon', () =>
        onDealWon({
          accountId: actor.accountId,
          actorUserId: actor.userId,
          transitionId: result.transition_id,
          dealId: deal.id,
          contactId: deal.contact_id,
          conversationId:
            'contactId' in input ? (input.conversationId ?? null) : null,
          value: Number(deal.value),
          currency: currencyCode(deal.currency),
          closedAt,
          undoUntil,
          isNewCustomer: result.is_new_customer,
          createdDeal: result.created,
          source: input.source,
        })
      );
  }
  return result;
}

export function closeDealAsLost(
  actor: Actor,
  input: Target &
    CloseInput & { reasonId?: string | null; reasonNote?: string | null }
) {
  return operation<CloseSuccess | DealFailure>('deal_close', actor, {
    ...sqlTarget(input),
    p_request: input.requestId,
    p_source: input.source,
    p_action: 'lost',
    p_reason: input.reasonId,
    p_note: input.reasonNote,
  });
}

export async function undoDealClose(actor: Actor, transitionId: string) {
  const result = await operation<CloseSuccess | DealFailure>(
    'deal_undo',
    actor,
    { p_transition: transitionId }
  );
  if (result.ok && !result.replayed && result.action !== 'reopen') {
    const action = result.action;
    await notify('onDealCloseUndone', () =>
      onDealCloseUndone({
        accountId: actor.accountId,
        actorUserId: actor.userId,
        transitionId,
        action,
        dealId: result.deal?.id ?? null,
      })
    );
  }
  return result;
}

export async function reopenDeal(
  actor: Actor,
  input: CloseInput & { dealId: string; stageId?: string | null }
) {
  const result = await operation<CloseSuccess | DealFailure>(
    'deal_reopen',
    actor,
    {
      p_request: input.requestId,
      p_source: input.source,
      p_deal: input.dealId,
      p_stage: input.stageId,
    }
  );
  if (
    result.ok &&
    !result.replayed &&
    (result.previous_status === 'won' || result.previous_status === 'lost')
  ) {
    const previousStatus = result.previous_status;
    await notify('onDealReopened', () =>
      onDealReopened({
        accountId: actor.accountId,
        actorUserId: actor.userId,
        transitionId: result.transition_id,
        dealId: input.dealId,
        previousStatus,
      })
    );
  }
  return result;
}

export function dealResponse(
  result: CloseSuccess | QuotingSuccess | DealFailure
): Response {
  if (result.ok)
    return Response.json({ ...result, undo_seconds: UNDO_SECONDS });
  return Response.json(
    {
      error: result.error.replaceAll('_', ' '),
      code: result.error,
      ...(result.recent ? { recent: result.recent } : {}),
    },
    { status: DEAL_ERROR_STATUS[result.error] ?? 500 }
  );
}
