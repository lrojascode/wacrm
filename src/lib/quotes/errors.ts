import { NextResponse } from 'next/server';

/** Código de un RAISE EXCEPTION 'quote_…' de la base, o null si es otro error. */
export function quoteDbErrorCode(
  error: { code?: string; message?: string } | null
): string | null {
  if (
    error?.code === 'P0001' &&
    error.message &&
    /^quote_[a-z_]+$/.test(error.message)
  ) {
    return error.message;
  }
  return null;
}

const BAD_REQUEST = new Set([
  'quote_invalid',
  'quote_invalid_line',
  'quote_invalid_quantity',
  'quote_invalid_price',
  'quote_invalid_discount',
  'quote_invalid_validity',
  'quote_invalid_note',
  'quote_invalid_name',
  'quote_invalid_number',
  'quote_too_many_lines',
  'quote_total_too_large',
  'import_invalid',
  'settings_invalid',
]);
const FORBIDDEN = new Set([
  'quote_forbidden',
  'quote_price_locked',
  'quote_discount_limit',
]);
const NOT_FOUND = new Set([
  'quote_not_found',
  'quote_contact_not_found',
  'quote_conversation_not_found',
]);
const CONFLICT = new Set([
  'quote_locked',
  'quote_empty',
  'quote_product_unavailable',
  'quote_currency_mismatch',
  'quote_changed',
  'quote_not_sendable',
  'quote_no_conversation',
  'quote_no_contact',
  'quote_file_missing',
  'quote_window_closed',
  'quote_accepted',
  'quote_not_numbered',
  'quote_not_sent',
  'quote_not_accepted',
  'quote_deal_closed',
  'quote_number_used',
  'catalog_full',
  'product_sku_taken',
]);

function statusOf(code: string): number {
  if (BAD_REQUEST.has(code) || code.startsWith('product_invalid')) return 400;
  if (FORBIDDEN.has(code)) return 403;
  if (NOT_FOUND.has(code)) return 404;
  if (CONFLICT.has(code)) return 409;
  if (code === 'quote_file_too_large') return 413;
  return 500;
}

/** Respuesta JSON `{ error, code }` con el estado HTTP de la tabla de códigos; `field` dice qué campo falló. */
export function quoteErrorResponse(code: string, field?: string): NextResponse {
  return NextResponse.json(
    { error: code.replaceAll('_', ' '), code, ...(field ? { field } : {}) },
    { status: statusOf(code) }
  );
}
