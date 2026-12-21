import { withRoute } from '@/lib/auth/guard';
import {
  checkRateLimit,
  RATE_LIMITS,
  rateLimitResponse,
} from '@/lib/rate-limit';
import { supabaseAdminTyped } from '@/lib/supabase/admin';
import { quoteErrorResponse } from '@/lib/quotes/errors';
import { parseSettingsInput } from '@/lib/quotes/validate';

export const PUT = withRoute({ minRole: 'admin' }, async (ctx, request) => {
  const limit = checkRateLimit(`admin:${ctx.userId}`, RATE_LIMITS.adminAction);
  if (!limit.success) return rateLimitResponse(limit);

  const parsed = parseSettingsInput(await request.json().catch(() => null));
  if (!parsed.ok) return quoteErrorResponse(parsed.code, parsed.field);

  const { data, error } = await supabaseAdminTyped()
    .from('quote_settings')
    .upsert(
      {
        account_id: ctx.accountId,
        ...parsed.value,
        updated_by: ctx.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'account_id' }
    )
    .select('*')
    .single();
  if (error) throw error;
  return Response.json({ settings: data });
});
