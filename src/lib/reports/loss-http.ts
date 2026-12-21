// Informe de pérdidas: lectura de la petición. Solo en el servidor.
import type { AccountContext } from '@/lib/auth/account';
import { supabaseAdminTyped } from '@/lib/supabase/admin';

import { LIST_DIMENSIONS, type ListDimension } from './loss-math';
import { readPeriod } from './loss-period';
import {
  accountToday,
  lossScope,
  type LossFilter,
  type LossQuery,
  type LossScope,
} from './losses';

export type LossErrorCode =
  | 'invalid_period'
  | 'invalid_request'
  | 'pipeline_not_found'
  | 'seller_not_found'
  | 'timeout';

export const LOSS_ERROR_STATUS: Record<LossErrorCode, number> = {
  invalid_period: 400,
  invalid_request: 400,
  pipeline_not_found: 404,
  seller_not_found: 404,
  timeout: 504,
};

const TEXT: Record<LossErrorCode, string> = {
  invalid_period: 'Invalid period',
  invalid_request: 'Invalid request',
  pipeline_not_found: 'Pipeline not found',
  seller_not_found: 'Salesperson not found',
  timeout: 'The report took too long',
};

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function lossError(code: LossErrorCode): Response {
  return Response.json(
    { error: TEXT[code], code },
    {
      status: LOSS_ERROR_STATUS[code],
      headers: { 'Cache-Control': 'private, no-store' },
    }
  );
}

/** El corte llega como excepción o dentro del `error` que devuelve supabase-js. */
export function isTimeout(error: unknown): boolean {
  if (
    error instanceof DOMException &&
    ['TimeoutError', 'AbortError'].includes(error.name)
  ) {
    return true;
  }
  const message = String((error as { message?: unknown })?.message ?? '');
  return message.includes('TimeoutError') || message.includes('AbortError');
}

export type LossRequest =
  | {
      ok: true;
      query: LossQuery;
      scope: LossScope;
      today: string;
      timeZone: string;
    }
  | { ok: false; response: Response };

const refuse = (code: LossErrorCode): LossRequest => ({
  ok: false,
  response: lossError(code),
});

export async function readLossRequest(
  ctx: AccountContext,
  url: URL
): Promise<LossRequest> {
  const { today, timeZone } = await accountToday(ctx.accountId);
  const period = readPeriod(
    url.searchParams.get('from'),
    url.searchParams.get('to'),
    today
  );
  if (!period) return refuse('invalid_period');

  const db = supabaseAdminTyped();
  let pipelineId: string | null = null;
  const pipeline = url.searchParams.get('pipeline');
  if (pipeline) {
    if (!UUID.test(pipeline)) return refuse('invalid_request');
    const { data, error } = await db
      .from('pipelines')
      .select('id')
      .eq('account_id', ctx.accountId)
      .eq('id', pipeline)
      .maybeSingle();
    if (error) throw error;
    if (!data) return refuse('pipeline_not_found');
    pipelineId = data.id;
  }

  const scope = await lossScope(ctx);
  let assignee: string | null = null;
  let unassigned = false;
  if (scope.kind === 'own') {
    assignee = scope.profileId;
  } else {
    const seller = url.searchParams.get('seller');
    if (seller === 'none') {
      unassigned = true;
    } else if (seller) {
      if (!UUID.test(seller)) return refuse('invalid_request');
      const { data, error } = await db
        .from('profiles')
        .select('id')
        .eq('account_id', ctx.accountId)
        .eq('id', seller)
        .maybeSingle();
      if (error) throw error;
      if (!data) return refuse('seller_not_found');
      assignee = data.id;
    }
  }

  return {
    ok: true,
    query: { period, pipelineId, assignee, unassigned },
    scope,
    today,
    timeZone,
  };
}

/** `null`: sin filtro. `'invalid'`: mal formado. */
export function readLossFilter(
  url: URL,
  scope: LossScope
): LossFilter | null | 'invalid' {
  const dim = url.searchParams.get('dim');
  const key = url.searchParams.get('key');
  if (dim === null && key === null) return null;
  if (dim === null || key === null) return 'invalid';
  if (!(LIST_DIMENSIONS as readonly string[]).includes(dim)) return 'invalid';
  if (key.length === 0 || key.length > 200) return 'invalid';
  if (scope.kind === 'own' && dim === 'seller') return 'invalid';
  return { dim: dim as ListDimension, key };
}
