import { withRoute } from '@/lib/auth/guard';
import {
  checkRateLimit,
  RATE_LIMITS,
  rateLimitResponse,
} from '@/lib/rate-limit';
import { supabaseAdminTyped } from '@/lib/supabase/admin';
import { MAX_PRODUCTS_PER_ACCOUNT } from '@/lib/quotes/limits';
import { quoteErrorResponse } from '@/lib/quotes/errors';
import { isOwnProductImage, parseProductInput } from '@/lib/quotes/validate';
import {
  accountCurrency,
  countProducts,
  productColumns,
} from '@/lib/products/server';

export const POST = withRoute({ minRole: 'admin' }, async (ctx, request) => {
  const limit = checkRateLimit(`admin:${ctx.userId}`, RATE_LIMITS.adminAction);
  if (!limit.success) return rateLimitResponse(limit);

  const raw: unknown = await request.json().catch(() => null);
  const body =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : null;
  if (body && body.currency === undefined)
    body.currency = await accountCurrency(ctx.accountId);

  const parsed = parseProductInput(body, false);
  if (!parsed.ok) return quoteErrorResponse(parsed.code);
  const input = parsed.value;
  if (input.image_url && !isOwnProductImage(input.image_url, ctx.accountId)) {
    return quoteErrorResponse('product_invalid_image');
  }

  if ((await countProducts(ctx.accountId)) >= MAX_PRODUCTS_PER_ACCOUNT) {
    return quoteErrorResponse('catalog_full');
  }

  const { name, unit_price, currency, ...rest } = productColumns(input);
  const { data, error } = await supabaseAdminTyped()
    .from('products')
    .insert({
      ...rest,
      account_id: ctx.accountId,
      created_by: ctx.userId,
      name: name as string,
      unit_price: unit_price as number,
      currency: currency as string,
    })
    .select('*')
    .single();
  if (error?.code === '23505') return quoteErrorResponse('product_sku_taken');
  if (error) throw error;
  return Response.json({ product: data }, { status: 201 });
});
