import { currencyDecimals } from './money';
import {
  MAX_DESCRIPTION,
  MAX_NAME,
  MAX_REPURCHASE_DAYS,
  MAX_SKU,
  MAX_UNIT,
} from './limits';

export type Parsed<T> = { ok: true; value: T } | { ok: false; code: string };

export interface ProductInput {
  name: string;
  sku: string | null;
  description: string | null;
  /** Cadena con punto: "12.50". */
  unit_price: string;
  currency: string;
  unit: string;
  image_url: string | null;
  repurchase_days: number | null;
  sort_order: number;
  is_active: boolean;
}

const PRICE = /^\d{1,10}(\.\d{1,2})?$/;
const MAX_IMAGE_URL = 1000;

/** Una foto del catálogo vive en la carpeta pública de la propia empresa. */
export function isOwnProductImage(url: string, accountId: string): boolean {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!base) return false;
  const prefix = `${base}/storage/v1/object/public/chat-media/account-${accountId}/`;
  // Un tramo `..` o codificado haría salir la ruta de la carpeta de la empresa.
  return (
    url.startsWith(prefix) &&
    !/(^|\/)\.\.(\/|$)|%2e|%2f|\\/i.test(url.slice(prefix.length))
  );
}

function fail(code: string): { ok: false; code: string } {
  return { ok: false, code };
}

/**
 * Valida el cuerpo de un producto. Con `partial` solo mira los campos presentes.
 * Los textos vacíos de `sku` y `description` quedan como `null`.
 */
export function parseProductInput(
  body: unknown,
  partial: boolean
): Parsed<Partial<ProductInput>> {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return fail('product_invalid');
  const input = body as Record<string, unknown>;
  const has = (key: string) => key in input && input[key] !== undefined;
  const out: Partial<ProductInput> = {};

  if (has('name') || !partial) {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (name.length < 1 || name.length > MAX_NAME)
      return fail('product_invalid_name');
    out.name = name;
  }

  if (has('sku')) {
    if (input.sku === null) out.sku = null;
    else {
      if (typeof input.sku !== 'string') return fail('product_invalid_sku');
      const sku = input.sku.trim();
      if (sku.length > MAX_SKU || /[\r\n]/.test(sku))
        return fail('product_invalid_sku');
      out.sku = sku || null;
    }
  }

  if (has('description')) {
    if (input.description === null) out.description = null;
    else {
      if (
        typeof input.description !== 'string' ||
        input.description.length > MAX_DESCRIPTION
      )
        return fail('product_invalid_description');
      out.description = input.description.trim() || null;
    }
  }

  if (has('currency')) {
    if (
      typeof input.currency !== 'string' ||
      !/^[A-Z]{3}$/.test(input.currency)
    )
      return fail('product_invalid_currency');
    out.currency = input.currency;
  }

  if (has('unit_price') || !partial) {
    const price = input.unit_price;
    if (typeof price !== 'string' || !PRICE.test(price))
      return fail('product_invalid_price');
    const currency =
      out.currency ??
      (typeof input.currency === 'string' ? input.currency : null);
    if (
      currency &&
      currencyDecimals(currency) === 0 &&
      /\.\d*[1-9]/.test(price)
    )
      return fail('product_invalid_price');
    out.unit_price = price;
  }

  if (has('unit')) {
    if (typeof input.unit !== 'string' || input.unit.length > MAX_UNIT)
      return fail('product_invalid_unit');
    out.unit = input.unit.trim();
  }

  if (has('repurchase_days')) {
    const days = input.repurchase_days;
    if (days === null) out.repurchase_days = null;
    else if (
      typeof days === 'number' &&
      Number.isInteger(days) &&
      days >= 1 &&
      days <= MAX_REPURCHASE_DAYS
    )
      out.repurchase_days = days;
    else return fail('product_invalid_repurchase');
  }

  if (has('image_url')) {
    if (input.image_url === null) out.image_url = null;
    else if (
      typeof input.image_url === 'string' &&
      input.image_url.length <= MAX_IMAGE_URL
    )
      out.image_url = input.image_url;
    else return fail('product_invalid_image');
  }

  if (has('sort_order')) {
    const order = input.sort_order;
    if (
      typeof order !== 'number' ||
      !Number.isInteger(order) ||
      Math.abs(order) > 1_000_000
    )
      return fail('product_invalid');
    out.sort_order = order;
  }

  if (has('is_active')) {
    if (typeof input.is_active !== 'boolean') return fail('product_invalid');
    out.is_active = input.is_active;
  }

  return { ok: true, value: out };
}
