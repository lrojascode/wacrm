import { withRoute } from '@/lib/auth/guard';
import { badRequest, readBody, type DealParams } from '@/lib/deals/http';
import {
  duplicateReason,
  LOSS_REASON_COLUMNS,
  reasonLabel,
} from '@/lib/deals/loss-reasons';
import { isUuid } from '@/lib/http/uuid';
import { supabaseAdminTyped } from '@/lib/supabase/admin';
import type { TablesUpdate } from '@/types/database';

export const PATCH = withRoute(
  { minRole: 'admin' },
  async (ctx, request, { params }: DealParams) => {
    const { id } = await params;
    const body = await readBody(request);
    if (!isUuid(id) || !body) return badRequest();
    const update: TablesUpdate<'deal_loss_reasons'> = {};
    if ('label' in body) {
      const label = reasonLabel(body.label);
      if (!label) return badRequest();
      update.label = label;
    }
    if ('allows_note' in body) {
      if (typeof body.allows_note !== 'boolean') return badRequest();
      update.allows_note = body.allows_note;
    }
    if ('position' in body) {
      if (
        typeof body.position !== 'number' ||
        !Number.isInteger(body.position) ||
        body.position < 0 ||
        body.position > 999
      )
        return badRequest();
      update.position = body.position;
    }
    if ('archived' in body) {
      if (typeof body.archived !== 'boolean') return badRequest();
      update.archived_at = body.archived ? new Date().toISOString() : null;
    }
    if (!Object.keys(update).length) return badRequest();

    const { data, error } = await supabaseAdminTyped()
      .from('deal_loss_reasons')
      .update({ ...update, updated_at: new Date().toISOString() })
      .eq('account_id', ctx.accountId)
      .eq('id', id)
      .select(LOSS_REASON_COLUMNS)
      .maybeSingle();
    if (error?.code === '23505') return duplicateReason();
    if (error) throw error;
    return data
      ? Response.json({ reason: data })
      : Response.json(
          { error: 'Not found', code: 'not_found' },
          { status: 404 }
        );
  }
);
