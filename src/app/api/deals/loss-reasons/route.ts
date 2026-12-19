import { withRoute } from '@/lib/auth/guard';
import { badRequest, readBody } from '@/lib/deals/http';
import {
  duplicateReason,
  listLossReasons,
  LOSS_REASON_COLUMNS,
  reasonLabel,
} from '@/lib/deals/loss-reasons';
import { supabaseAdminTyped } from '@/lib/supabase/admin';

export const GET = withRoute(
  { minRole: 'viewer', permissions: ['pipeline.read'] },
  async (ctx, request) =>
    Response.json({
      reasons: await listLossReasons(
        ctx.accountId,
        new URL(request.url).searchParams.get('all') === '1'
      ),
    })
);

export const POST = withRoute({ minRole: 'admin' }, async (ctx, request) => {
  const body = await readBody(request);
  const label = reasonLabel(body?.label);
  const allowsNote = body?.allows_note;
  if (!label || (allowsNote !== undefined && typeof allowsNote !== 'boolean'))
    return badRequest();
  const reasons = await listLossReasons(ctx.accountId, true);
  if (reasons.filter((reason) => !reason.archived_at).length >= 30) {
    return Response.json(
      { error: 'Too many active loss reasons', code: 'too_many' },
      { status: 409 }
    );
  }
  const { data, error } = await supabaseAdminTyped()
    .from('deal_loss_reasons')
    .insert({
      account_id: ctx.accountId,
      created_by: ctx.userId,
      label,
      allows_note: allowsNote ?? false,
      position: (reasons.at(-1)?.position ?? -1) + 1,
    })
    .select(LOSS_REASON_COLUMNS)
    .single();
  if (error?.code === '23505') return duplicateReason();
  if (error) throw error;
  return Response.json({ reason: data }, { status: 201 });
});
