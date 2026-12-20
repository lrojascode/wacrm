import { withRoute } from '@/lib/auth/guard';
import { isUuid } from '@/lib/http/uuid';
import { supabaseAdminTyped } from '@/lib/supabase/admin';

// Qué pasó con el envío de un negocio, sin cuerpos ni códigos del proveedor: lo puede
// leer cualquiera que vea negocios.

export const GET = withRoute(
  { minRole: 'viewer', permissions: ['pipeline.read'] },
  async (ctx, _request, { params }: { params: Promise<{ id: string }> }) => {
    const { id } = await params;
    if (!isUuid(id))
      return Response.json({ error: 'Not found' }, { status: 404 });
    const db = supabaseAdminTyped();
    const { data: deal, error: dealError } = await db
      .from('deals')
      .select('id')
      .eq('account_id', ctx.accountId)
      .eq('id', id)
      .maybeSingle();
    if (dealError) throw dealError;
    if (!deal) return Response.json({ error: 'Not found' }, { status: 404 });
    const { data, error } = await db
      .from('conversion_events')
      .select(
        'id, destination, event_name, status, reason, value, currency, occurred_at, sent_at, attempts, next_attempt_at, test_event, window_days'
      )
      .eq('account_id', ctx.accountId)
      .eq('deal_id', id)
      .order('created_at');
    if (error) throw error;
    return Response.json({ events: data ?? [] });
  }
);
