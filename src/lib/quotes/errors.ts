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

const CONFLICT = new Set(['catalog_full', 'product_sku_taken']);

function statusOf(code: string): number {
  if (CONFLICT.has(code)) return 409;
  if (
    code.startsWith('product_invalid') ||
    code === 'import_invalid' ||
    code === 'settings_invalid'
  )
    return 400;
  return 500;
}

/** Respuesta JSON `{ error, code }` con el estado HTTP de la tabla de códigos. */
export function quoteErrorResponse(code: string): NextResponse {
  return NextResponse.json(
    { error: code.replaceAll('_', ' '), code },
    { status: statusOf(code) }
  );
}
