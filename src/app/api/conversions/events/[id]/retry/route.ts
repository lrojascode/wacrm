import { withRoute } from '@/lib/auth/guard';
import { isUuid } from '@/lib/http/uuid';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdminTyped } from '@/lib/supabase/admin';

// Devuelve a la cola un envío fallido o sin confirmar. No envía nada aquí: la tarea
// programada lo toma y vuelve a pasar por todas las comprobaciones.

export const POST = withRoute(
  { minRole: 'owner' },
  async (ctx, _request, { params }: { params: Promise<{ id: string }> }) => {
    const limit = checkRateLimit(
      `admin:conversions:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { id } = await params;
    if (!isUuid(id))
      return Response.json({ error: 'Not found' }, { status: 404 });
    const { data, error } = await supabaseAdminTyped().rpc('conversion_retry', {
      p_account: ctx.accountId,
      p_id: id,
      p_actor: ctx.userId,
    });
    if (error) throw error;
    if (data === 'ok') return Response.json({ ok: true });
    if (data === 'not_found')
      return Response.json({ error: 'Not found' }, { status: 404 });
    return Response.json(
      { error: 'Cannot retry', code: data },
      { status: 409 }
    );
  }
);
