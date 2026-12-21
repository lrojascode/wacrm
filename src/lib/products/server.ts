import type { TablesInsert } from '@/types/database';
import { supabaseAdminTyped } from '@/lib/supabase/admin';
import type { ProductInput } from '@/lib/quotes/validate';

/** Moneda de la empresa; `USD` si todavía no tiene una. */
export async function accountCurrency(accountId: string): Promise<string> {
  const { data, error } = await supabaseAdminTyped()
    .from('accounts')
    .select('default_currency')
    .eq('id', accountId)
    .maybeSingle();
  if (error) throw error;
  return data?.default_currency || 'USD';
}

/** Cuántos productos tiene la empresa (activos y archivados). */
export async function countProducts(accountId: string): Promise<number> {
  const { count, error } = await supabaseAdminTyped()
    .from('products')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId);
  if (error) throw error;
  return count ?? 0;
}

/** Campos de un producto listos para escribir (el precio viaja como cadena y se guarda como número). */
export function productColumns(input: Partial<ProductInput>): Omit<
  TablesInsert<'products'>,
  'account_id' | 'name' | 'unit_price' | 'currency'
> & {
  name?: string;
  unit_price?: number;
  currency?: string;
} {
  const { unit_price, ...rest } = input;
  return {
    ...rest,
    ...(unit_price !== undefined ? { unit_price: Number(unit_price) } : {}),
  };
}
