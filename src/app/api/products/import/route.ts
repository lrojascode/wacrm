import { withRoute } from '@/lib/auth/guard';
import {
  checkRateLimit,
  RATE_LIMITS,
  rateLimitResponse,
} from '@/lib/rate-limit';
import { supabaseAdminTyped } from '@/lib/supabase/admin';
import {
  MAX_IMPORT_ROWS_PER_REQUEST,
  MAX_PRODUCTS_PER_ACCOUNT,
} from '@/lib/quotes/limits';
import { quoteErrorResponse } from '@/lib/quotes/errors';
import { parseProductInput } from '@/lib/quotes/validate';
import { accountCurrency, productColumns } from '@/lib/products/server';
import type { TablesInsert } from '@/types/database';

const keyOf = (sku: string | null | undefined, name: string) =>
  sku ? `sku:${sku.toLowerCase()}` : `name:${name.trim().toLowerCase()}`;

export const POST = withRoute({ minRole: 'admin' }, async (ctx, request) => {
  const limit = checkRateLimit(
    `product-import:${ctx.userId}`,
    RATE_LIMITS.productImport
  );
  if (!limit.success) return rateLimitResponse(limit);

  const body: unknown = await request.json().catch(() => null);
  const record =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  const rows = record?.rows;
  if (
    !record ||
    (record.mode !== 'skip' && record.mode !== 'update') ||
    !Array.isArray(rows) ||
    rows.length < 1 ||
    rows.length > MAX_IMPORT_ROWS_PER_REQUEST
  ) {
    return quoteErrorResponse('import_invalid');
  }
  const mode = record.mode;
  const db = supabaseAdminTyped();
  const fallbackCurrency = await accountCurrency(ctx.accountId);

  const existing = new Map<string, string>();
  let total = 0;
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('products')
      .select('id, sku, name')
      .eq('account_id', ctx.accountId)
      .order('id')
      .range(from, from + 999);
    if (error) throw error;
    for (const product of data) {
      existing.set(keyOf(product.sku, product.name), product.id);
      // Una clave por código y otra por nombre: el nombre solo cuenta si no hay código.
    }
    total += data.length;
    if (data.length < 1000) break;
  }

  const seen = new Set<string>();
  const fresh: { index: number; row: TablesInsert<'products'> }[] = [];
  const updates: { id: string; fields: ReturnType<typeof productColumns> }[] =
    [];
  const failed: { index: number; code: string }[] = [];
  let skipped = 0;

  rows.forEach((raw, index) => {
    const source =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? { ...(raw as Record<string, unknown>) }
        : raw;
    if (
      source &&
      typeof source === 'object' &&
      (source as Record<string, unknown>).currency === undefined
    ) {
      (source as Record<string, unknown>).currency = fallbackCurrency;
    }
    const parsed = parseProductInput(source, false);
    if (!parsed.ok) {
      failed.push({ index, code: parsed.code });
      return;
    }
    const input = parsed.value;
    const key = keyOf(input.sku, input.name as string);
    if (seen.has(key)) {
      skipped += 1;
      return;
    }
    seen.add(key);
    const id = existing.get(key);
    if (id) {
      if (mode === 'skip') {
        skipped += 1;
        return;
      }
      const {
        name,
        sku,
        description,
        unit_price,
        currency,
        unit,
        repurchase_days,
      } = input;
      updates.push({
        id,
        fields: productColumns({
          name,
          sku,
          description,
          unit_price,
          currency,
          unit,
          repurchase_days,
        }),
      });
      return;
    }
    const { name, unit_price, currency, ...rest } = productColumns(input);
    // Lo que no es del archivo (foto, archivado, orden) queda con su valor por defecto.
    const {
      image_url: _image,
      is_active: _active,
      sort_order: _order,
      ...fields
    } = rest;
    void _image;
    void _active;
    void _order;
    fresh.push({
      index,
      row: {
        ...fields,
        account_id: ctx.accountId,
        created_by: ctx.userId,
        name: name as string,
        unit_price: unit_price as number,
        currency: currency as string,
      },
    });
  });

  if (total + fresh.length > MAX_PRODUCTS_PER_ACCOUNT)
    return quoteErrorResponse('catalog_full');

  let updated = 0;
  for (const { id, fields } of updates) {
    const { data, error } = await db
      .from('products')
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select('id')
      .maybeSingle();
    if (error?.code === '23505') {
      skipped += 1;
      continue;
    }
    if (error) throw error;
    if (data) updated += 1;
  }

  let created = 0;
  if (fresh.length > 0) {
    const { error } = await db
      .from('products')
      .insert(fresh.map((item) => item.row));
    if (!error) created = fresh.length;
    else if (error.code !== '23505') throw error;
    else {
      for (const item of fresh) {
        const single = await db.from('products').insert(item.row);
        if (!single.error) created += 1;
        else if (single.error.code === '23505') skipped += 1;
        else throw single.error;
      }
    }
  }

  return Response.json({ created, updated, skipped, failed });
});
