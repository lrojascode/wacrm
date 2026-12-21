import { withRoute } from '@/lib/auth/guard';
import {
  checkRateLimit,
  RATE_LIMITS,
  rateLimitResponse,
} from '@/lib/rate-limit';
import { supabaseAdminTyped } from '@/lib/supabase/admin';
import { quoteDbErrorCode, quoteErrorResponse } from '@/lib/quotes/errors';
import { parseNextNumber } from '@/lib/quotes/validate';

/** Número que recibirá la próxima cotización de la empresa. */
export const GET = withRoute({ minRole: 'viewer' }, async (ctx) => {
  const { data, error } = await supabaseAdminTyped()
    .from('quote_counters')
    .select('last_number')
    .eq('account_id', ctx.accountId)
    .maybeSingle();
  if (error) throw error;
  return Response.json({ next_number: Number(data?.last_number ?? 0) + 1 });
});

/** Empieza o salta la numeración a un número más alto; nunca vuelve atrás. */
export const PUT = withRoute({ minRole: 'admin' }, async (ctx, request) => {
  const limit = checkRateLimit(`admin:${ctx.userId}`, RATE_LIMITS.adminAction);
  if (!limit.success) return rateLimitResponse(limit);

  const body = await request.json().catch(() => null);
  const next = parseNextNumber(
    body && typeof body === 'object' ? body.next_number : null
  );
  if (next === null) return quoteErrorResponse('quote_invalid_number');

  const { data, error } = await supabaseAdminTyped().rpc(
    'set_quote_next_number',
    { p_account: ctx.accountId, p_next: next }
  );
  if (error) {
    const code = quoteDbErrorCode(error);
    if (code) return quoteErrorResponse(code);
    throw error;
  }
  return Response.json({ next_number: Number(data) });
});
