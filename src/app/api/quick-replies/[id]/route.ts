import { isUuid } from '@/lib/http/uuid';
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { parseQuickReplyPatch } from '@/lib/quick-replies/input';
import { quickReplyWriteError } from '../errors';

// Update / delete a single quick reply. Quick replies are account-
// shared, so every mutation is scoped by `account_id` (the service-role
// client bypasses the agent-gated RLS, so both the role check and the
// account scope are enforced here).

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  let ctx;
  try {
    ctx = await requireRole('agent');
  } catch (err) {
    return toErrorResponse(err);
  }

  if (!isUuid(id))
    return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const parsed = parseQuickReplyPatch(await request.json().catch(() => null));
  if (!parsed.ok) {
    return NextResponse.json(
      { error: parsed.error, code: parsed.code, variables: parsed.variables },
      { status: 400 }
    );
  }
  const { update } = parsed;
  if (Object.keys(update).length === 0) {
    return NextResponse.json({ ok: true });
  }

  const { error } = await supabaseAdmin()
    .from('quick_replies')
    .update(update)
    .eq('id', id)
    .eq('account_id', ctx.accountId);
  if (error) return quickReplyWriteError(error);
  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  let ctx;
  try {
    ctx = await requireRole('agent');
  } catch (err) {
    return toErrorResponse(err);
  }

  if (!isUuid(id))
    return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const { error } = await supabaseAdmin()
    .from('quick_replies')
    .delete()
    .eq('id', id)
    .eq('account_id', ctx.accountId);
  if (error)
    return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
