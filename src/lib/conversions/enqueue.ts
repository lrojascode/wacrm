import { supabaseAdminTyped } from '@/lib/supabase/admin';

/** Anota los envíos que tocan de un negocio. Devuelve cuántas filas creó (0 si el envío está apagado). */
export async function enqueueDealConversions(
  accountId: string,
  dealId: string
): Promise<number> {
  const { data, error } = await supabaseAdminTyped().rpc(
    'meta_conversion_enqueue',
    { p_account: accountId, p_deal: dealId }
  );
  if (error) throw error;
  return data ?? 0;
}

/** La venta se deshizo: cancela lo que esperaba. */
export async function cancelUndoneConversions(
  accountId: string,
  transitionId: string
): Promise<number> {
  const { data, error } = await supabaseAdminTyped().rpc(
    'conversion_cancel_undone',
    { p_account: accountId, p_transition: transitionId }
  );
  if (error) throw error;
  return data ?? 0;
}
