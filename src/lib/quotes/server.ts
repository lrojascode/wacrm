import type { Json } from '@/types/database';
import { supabaseAdminTyped } from '@/lib/supabase/admin';
import type { DraftInput } from './validate';
import type { Quote, QuoteLine } from './types';

/** Cuerpo que espera la función SQL `save_quote_draft`. */
export function draftPayload(input: DraftInput): Json {
  const payload: Record<string, Json | undefined> = {
    contact_id: input.contact_id,
    conversation_id: input.conversation_id,
    note: input.note,
    discount_type: input.discount_type,
    discount_value: input.discount_value,
    validity_unit: input.validity_unit,
    validity_amount: input.validity_amount,
    lines: input.lines.map((line) => ({
      product_id: line.product_id,
      quantity: line.quantity,
      unit_price: line.unit_price,
      ...(line.product_id === null
        ? {
            name: line.name,
            description: line.description,
            unit: line.unit,
          }
        : {}),
    })),
  };
  return Object.fromEntries(
    Object.entries(payload).filter(([, value]) => value !== undefined)
  ) as Json;
}

/** La cotización de la empresa y sus líneas; null si no existe en ella. */
export async function readQuote(
  accountId: string,
  id: string
): Promise<{ quote: Quote; lines: QuoteLine[] } | null> {
  const db = supabaseAdminTyped();
  const { data: quote, error } = await db
    .from('quotes')
    .select('*')
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw error;
  if (!quote) return null;
  const { data: lines, error: linesError } = await db
    .from('quote_lines')
    .select('*')
    .eq('quote_id', id)
    .eq('account_id', accountId)
    .order('position');
  if (linesError) throw linesError;
  return {
    quote: quote as unknown as Quote,
    lines: (lines ?? []) as unknown as QuoteLine[],
  };
}
