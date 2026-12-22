import { withRoute } from '@/lib/auth/guard';
import { supabaseAdminTyped } from '@/lib/supabase/admin';
import { quoteErrorResponse } from '@/lib/quotes/errors';
import { MAX_SELLER_NAME } from '@/lib/quotes/limits';
import { parsePersonName } from '@/lib/quotes/validate';

/** Guarda el nombre de asesor de quien llama; vacío vuelve al del perfil. */
export const PUT = withRoute({ minRole: 'agent' }, async (ctx, request) => {
  const body = await request.json().catch(() => null);
  const parsed = parsePersonName(
    body && typeof body === 'object' ? body.name : 1,
    MAX_SELLER_NAME
  );
  if (!parsed.ok) return quoteErrorResponse('quote_invalid_name');

  const db = supabaseAdminTyped();
  if (parsed.value === null) {
    const { error } = await db
      .from('quote_sellers')
      .delete()
      .eq('account_id', ctx.accountId)
      .eq('user_id', ctx.userId);
    if (error) throw error;
  } else {
    const { error } = await db.from('quote_sellers').upsert(
      {
        account_id: ctx.accountId,
        user_id: ctx.userId,
        name: parsed.value,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'account_id,user_id' }
    );
    if (error) throw error;
  }
  return Response.json({ name: parsed.value });
});
