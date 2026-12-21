import { withRoute } from '@/lib/auth/guard';
import { isUuid } from '@/lib/http/uuid';
import { supabaseAdminTyped } from '@/lib/supabase/admin';
import { quoteErrorResponse } from '@/lib/quotes/errors';
import { isOwnProductImage, parseProductInput } from '@/lib/quotes/validate';
import { productColumns } from '@/lib/products/server';

type Params = { params: Promise<{ id: string }> };

const notFound = () =>
  Response.json(
    { error: 'Product not found', code: 'product_not_found' },
    { status: 404 }
  );

export const PATCH = withRoute(
  { minRole: 'admin' },
  async (ctx, request, { params }: Params) => {
    const { id } = await params;
    if (!isUuid(id)) return notFound();

    const raw: unknown = await request.json().catch(() => null);
    const body =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? { ...(raw as Record<string, unknown>) }
        : null;
    const db = supabaseAdminTyped();

    // El precio se valida contra la moneda final: la del cuerpo o la que ya tiene el producto.
    if (body && body.unit_price !== undefined && body.currency === undefined) {
      const { data } = await db
        .from('products')
        .select('currency')
        .eq('id', id)
        .eq('account_id', ctx.accountId)
        .maybeSingle();
      if (!data) return notFound();
      body.currency = data.currency;
    }

    const parsed = parseProductInput(body, true);
    if (!parsed.ok) return quoteErrorResponse(parsed.code);
    const input = parsed.value;
    if (Object.keys(input).length === 0)
      return quoteErrorResponse('product_invalid');
    if (input.image_url && !isOwnProductImage(input.image_url, ctx.accountId)) {
      return quoteErrorResponse('product_invalid_image');
    }

    const { data, error } = await db
      .from('products')
      .update({
        ...productColumns(input),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select('*')
      .maybeSingle();
    if (error?.code === '23505') return quoteErrorResponse('product_sku_taken');
    if (error) throw error;
    if (!data) return notFound();
    return Response.json({ product: data });
  }
);

export const DELETE = withRoute(
  { minRole: 'admin' },
  async (ctx, _request, { params }: Params) => {
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const { data, error } = await supabaseAdminTyped()
      .from('products')
      .delete()
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!data) return notFound();
    return Response.json({ ok: true });
  }
);
