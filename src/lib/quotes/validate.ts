import { isUuid } from '@/lib/http/uuid';
import { currencyDecimals, toCents } from './money';
import {
  MAX_DESCRIPTION,
  MAX_NAME,
  MAX_NOTE,
  MAX_QUOTE_LINES,
  MAX_REPURCHASE_DAYS,
  MAX_CUSTOMER_NAME,
  MAX_PAYMENT_BLOCKS,
  MAX_PAYMENT_BODY,
  MAX_PAYMENT_LINES,
  MAX_PAYMENT_TITLE,
  MAX_QUOTE_NUMBER,
  MAX_SELLER_LABEL,
  MAX_SELLER_NAME,
  MAX_SKU,
  MAX_UNIT,
  MAX_VALIDITY_DAYS,
  MAX_VALIDITY_HOURS,
} from './limits';
import type {
  DiscountType,
  PaymentBlock,
  QuoteSettings,
  ValidityUnit,
} from './types';

export type Parsed<T> =
  { ok: true; value: T } | { ok: false; code: string; field?: string };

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

// ---------------------------------------------------------------------------
// Cotización
// ---------------------------------------------------------------------------

export interface DraftLineInput {
  product_id: string | null;
  /** Cadena: "1.5". */
  quantity: string;
  /** Cadena o null (null: precio de catálogo). */
  unit_price: string | null;
  name?: string;
  description?: string;
  unit?: string;
}

export interface DraftInput {
  contact_id?: string;
  conversation_id?: string | null;
  note?: string | null;
  discount_type: DiscountType;
  discount_value: string;
  validity_unit?: ValidityUnit;
  validity_amount?: number;
  lines: DraftLineInput[];
}

const QUANTITY = /^\d{1,6}(\.\d{1,3})?$/;
const DISCOUNT_TYPES: readonly string[] = ['none', 'percent', 'amount'];

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validValidity(unit: unknown, amount: unknown): boolean {
  if (unit !== 'days' && unit !== 'hours') return false;
  if (typeof amount !== 'number' || !Number.isInteger(amount)) return false;
  return (
    amount >= 1 &&
    amount <= (unit === 'days' ? MAX_VALIDITY_DAYS : MAX_VALIDITY_HOURS)
  );
}

/**
 * Valida el cuerpo de un borrador. Las cantidades y los precios llegan siempre
 * como cadenas. Los códigos se comprueban en este orden: `quote_invalid`,
 * `quote_too_many_lines`, `quote_invalid_line`, `quote_invalid_quantity`,
 * `quote_invalid_price`, `quote_invalid_discount`, `quote_invalid_validity`,
 * `quote_invalid_note`.
 */
export function parseDraftInput(body: unknown): Parsed<DraftInput> {
  if (!isObject(body) || !Array.isArray(body.lines))
    return fail('quote_invalid');
  if (body.contact_id !== undefined && !isUuid(body.contact_id))
    return fail('quote_invalid');
  if (
    body.conversation_id !== undefined &&
    body.conversation_id !== null &&
    !isUuid(body.conversation_id)
  )
    return fail('quote_invalid');
  if (body.lines.length > MAX_QUOTE_LINES) return fail('quote_too_many_lines');

  const rows: Record<string, unknown>[] = [];
  for (const line of body.lines as unknown[]) {
    if (!isObject(line)) return fail('quote_invalid_line');
    if (line.product_id !== null && !isUuid(line.product_id))
      return fail('quote_invalid_line');
    if (line.product_id === null) {
      const name = typeof line.name === 'string' ? line.name.trim() : '';
      if (name.length < 1 || name.length > MAX_NAME)
        return fail('quote_invalid_line');
      if (
        line.description !== undefined &&
        (typeof line.description !== 'string' ||
          line.description.length > MAX_DESCRIPTION)
      )
        return fail('quote_invalid_line');
      if (
        line.unit !== undefined &&
        (typeof line.unit !== 'string' || line.unit.length > MAX_UNIT)
      )
        return fail('quote_invalid_line');
    }
    rows.push(line);
  }
  for (const line of rows) {
    const q = line.quantity;
    if (typeof q !== 'string' || !QUANTITY.test(q) || !/[1-9]/.test(q))
      return fail('quote_invalid_quantity');
  }
  for (const line of rows) {
    const price = line.unit_price;
    if (price === null) {
      if (line.product_id === null) return fail('quote_invalid_price');
    } else if (typeof price !== 'string' || !PRICE.test(price)) {
      return fail('quote_invalid_price');
    }
  }

  const type = body.discount_type;
  if (typeof type !== 'string' || !DISCOUNT_TYPES.includes(type))
    return fail('quote_invalid_discount');
  const rawValue = body.discount_value ?? (type === 'none' ? '0' : undefined);
  if (typeof rawValue !== 'string' || !PRICE.test(rawValue))
    return fail('quote_invalid_discount');
  if (type === 'percent' && toCents(rawValue) > 10000n)
    return fail('quote_invalid_discount');

  const hasUnit = body.validity_unit !== undefined;
  const hasAmount = body.validity_amount !== undefined;
  if (hasUnit !== hasAmount) return fail('quote_invalid_validity');
  if (hasUnit && !validValidity(body.validity_unit, body.validity_amount))
    return fail('quote_invalid_validity');

  let note: string | null = null;
  if (body.note !== undefined && body.note !== null) {
    if (typeof body.note !== 'string') return fail('quote_invalid_note');
    note = body.note.trim() || null;
    if (note && note.length > MAX_NOTE) return fail('quote_invalid_note');
  }

  const value: DraftInput = {
    discount_type: type as DiscountType,
    discount_value: rawValue,
    lines: rows.map((line) => {
      const out: DraftLineInput = {
        product_id: line.product_id as string | null,
        quantity: line.quantity as string,
        unit_price: line.unit_price as string | null,
      };
      if (line.product_id === null) {
        out.name = (line.name as string).trim();
        if (typeof line.description === 'string')
          out.description = line.description;
        if (typeof line.unit === 'string') out.unit = line.unit;
      }
      return out;
    }),
  };
  if (body.contact_id !== undefined)
    value.contact_id = body.contact_id as string;
  if (body.conversation_id !== undefined)
    value.conversation_id = body.conversation_id as string | null;
  if (body.note !== undefined) value.note = note;
  if (hasUnit) {
    value.validity_unit = body.validity_unit as ValidityUnit;
    value.validity_amount = body.validity_amount as number;
  }
  return { ok: true, value };
}

// ---------------------------------------------------------------------------
// Ajustes de cotización
// ---------------------------------------------------------------------------

const ROLES: readonly string[] = ['agent', 'supervisor', 'admin', 'owner'];

function badField(field: string): { ok: false; code: string; field: string } {
  return { ok: false, code: 'settings_invalid', field };
}

/** Texto opcional con tope: vacío pasa a null. `undefined` si no es válido. */
function optionalText(value: unknown, max: number): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (text.length > max) return undefined;
  return text || null;
}

/** Porcentaje de 0 a 100 con hasta 2 decimales, como número; null si no vale. */
function percent(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  try {
    const cents = toCents(value);
    return cents <= 10000n ? value : null;
  } catch {
    return null;
  }
}

/** Valida el cuerpo de Ajustes → Cotizaciones; todos los campos son obligatorios. */
export function parseSettingsInput(body: unknown): Parsed<QuoteSettings> {
  if (!isObject(body)) return badField('body');
  const b = body;

  if (b.format !== 'image' && b.format !== 'pdf') return badField('format');
  if (!validValidity(b.validity_unit, b.validity_amount))
    return badField('validity_amount');
  if (
    typeof b.number_prefix !== 'string' ||
    !/^[A-Za-z0-9-]{0,8}$/.test(b.number_prefix)
  )
    return badField('number_prefix');

  const business_name = optionalText(b.business_name, 80);
  if (business_name === undefined) return badField('business_name');
  const business_details = optionalText(b.business_details, 300);
  if (business_details === undefined) return badField('business_details');
  const footer_text = optionalText(b.footer_text, 400);
  if (footer_text === undefined) return badField('footer_text');
  const caption_template = optionalText(b.caption_template, 600);
  if (caption_template === undefined) return badField('caption_template');

  if (typeof b.show_logo !== 'boolean') return badField('show_logo');

  if (b.tax_mode !== 'hidden' && b.tax_mode !== 'included')
    return badField('tax_mode');
  if (typeof b.tax_label !== 'string' || b.tax_label.length > 12)
    return badField('tax_label');
  const tax_rate = percent(b.tax_rate);
  if (tax_rate === null) return badField('tax_rate');
  if (b.tax_mode === 'included') {
    if (b.tax_label.trim().length < 1) return badField('tax_label');
    if (tax_rate <= 0) return badField('tax_rate');
  }

  if (
    typeof b.price_edit_min_role !== 'string' ||
    !ROLES.includes(b.price_edit_min_role)
  )
    return badField('price_edit_min_role');
  const max_discount_percent = percent(b.max_discount_percent);
  if (max_discount_percent === null) return badField('max_discount_percent');

  let seller_label: string | null = null;
  if (b.seller_label !== null && b.seller_label !== undefined) {
    if (typeof b.seller_label !== 'string') return badField('seller_label');
    const label = b.seller_label.trim();
    if (label.length > MAX_SELLER_LABEL || /\p{Cc}/u.test(label))
      return badField('seller_label');
    seller_label = label || null;
  }

  const payment_title = optionalText(b.payment_title, 80);
  if (payment_title === undefined) return badField('payment_title');
  const payment_blocks = paymentBlocks(b.payment_blocks);
  if (payment_blocks === null) return badField('payment_blocks');
  if (b.doc_header !== 'dark' && b.doc_header !== 'light')
    return badField('doc_header');
  let doc_accent: string | null = null;
  if (b.doc_accent !== null && b.doc_accent !== '') {
    if (
      typeof b.doc_accent !== 'string' ||
      !/^#[0-9A-Fa-f]{6}$/.test(b.doc_accent)
    )
      return badField('doc_accent');
    doc_accent = b.doc_accent.toUpperCase();
  }

  return {
    ok: true,
    value: {
      format: b.format,
      validity_unit: b.validity_unit as ValidityUnit,
      validity_amount: b.validity_amount as number,
      number_prefix: b.number_prefix,
      business_name,
      business_details,
      footer_text,
      show_logo: b.show_logo,
      tax_mode: b.tax_mode,
      tax_label: b.tax_mode === 'included' ? b.tax_label.trim() : b.tax_label,
      tax_rate,
      price_edit_min_role:
        b.price_edit_min_role as QuoteSettings['price_edit_min_role'],
      max_discount_percent,
      caption_template,
      seller_label,
      payment_title,
      payment_blocks,
      doc_header: b.doc_header,
      doc_accent,
    },
  };
}

/** Columnas de datos de pago; las vacías se quitan. null si alguna no vale. */
function paymentBlocks(value: unknown): PaymentBlock[] | null {
  if (!Array.isArray(value) || value.length > MAX_PAYMENT_BLOCKS) return null;
  const out: PaymentBlock[] = [];
  for (const item of value) {
    if (!isObject(item)) return null;
    if (typeof item.title !== 'string' || typeof item.body !== 'string')
      return null;
    const title = item.title.trim();
    const body = item.body
      .split('\n')
      .map((line) => line.trim())
      .join('\n')
      .trim();
    if (title.length > MAX_PAYMENT_TITLE || /\p{Cc}/u.test(title)) return null;
    if (
      body.length > MAX_PAYMENT_BODY ||
      body.split('\n').length > MAX_PAYMENT_LINES ||
      /\p{Cc}/u.test(body.replaceAll('\n', ''))
    )
      return null;
    if (title || body) out.push({ title, body });
  }
  return out;
}

/** Nombre de una persona en el documento: un renglón; vacío es null. */
export function parsePersonName(
  value: unknown,
  max: number
): { ok: true; value: string | null } | { ok: false } {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false };
  const name = value.trim();
  if (name.length > max || /\p{Cc}/u.test(name)) return { ok: false };
  return { ok: true, value: name || null };
}

/** Próximo número de cotización: entero de 1 a MAX_QUOTE_NUMBER. */
export function parseNextNumber(value: unknown): number | null {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_QUOTE_NUMBER
    ? value
    : null;
}

export interface IssueInput {
  customer_name?: string | null;
  seller_name?: string | null;
  format?: 'image' | 'pdf';
}

/**
 * Lo elegido en el cotizador al generar: nombres de cliente y asesor y el
 * formato. Sin clave, no se toca.
 */
export function parseIssueNames(
  body: unknown
): { ok: true; value: IssueInput } | { ok: false } {
  if (body === null || body === undefined) return { ok: true, value: {} };
  if (!isObject(body)) return { ok: false };
  const value: IssueInput = {};
  if ('format' in body) {
    if (body.format !== 'image' && body.format !== 'pdf') return { ok: false };
    value.format = body.format;
  }
  if ('customer_name' in body) {
    const r = parsePersonName(body.customer_name, MAX_CUSTOMER_NAME);
    if (!r.ok) return r;
    value.customer_name = r.value;
  }
  if ('seller_name' in body) {
    const r = parsePersonName(body.seller_name, MAX_SELLER_NAME);
    if (!r.ok) return r;
    value.seller_name = r.value;
  }
  return { ok: true, value };
}
