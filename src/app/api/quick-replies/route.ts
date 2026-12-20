import { NextResponse } from 'next/server';
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  NO_ATTACHMENT,
  resolveAttachment,
} from '@/lib/quick-replies/attachment-server';
import {
  checkFinalState,
  parseQuickReplyCreate,
} from '@/lib/quick-replies/input';
import { quickReplyInputError, quickReplyWriteError } from './errors';

// Quick replies — reusable snippets (plain text or a saved interactive
// message) shared across the account. GET lists; POST creates. Mirrors
// the automations route: RLS-scoped read via the user client, service-
// role write after an explicit role check.

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const { data, error } = await supabase
      .from('quick_replies')
      .select('*')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(500);
    if (error)
      return NextResponse.json(
        { error: 'Failed to load quick replies' },
        { status: 500 }
      );
    return NextResponse.json({ quick_replies: data ?? [] });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  let ctx;
  try {
    ctx = await requireRole('agent');
  } catch (err) {
    return toErrorResponse(err);
  }

  const body: unknown = await request.json().catch(() => null);
  const parsed = parseQuickReplyCreate(body);
  if (!parsed.ok) return quickReplyInputError(parsed);

  const { row } = parsed;
  const attachment = (body as { attachment?: unknown }).attachment;
  const wantsAttachment = attachment !== undefined && attachment !== null;
  const final = checkFinalState({
    kind: row.kind,
    text: row.content_text ?? null,
    hasAttachment: wantsAttachment,
  });
  if (final) return quickReplyInputError(final);
  let columns = NO_ATTACHMENT;
  if (wantsAttachment) {
    const resolved = await resolveAttachment(attachment, ctx.accountId);
    if (!resolved.ok) return quickReplyInputError(resolved);
    columns = resolved.columns;
  }

  const { data, error } = await supabaseAdmin()
    .rpc('create_quick_reply', {
      p_account: ctx.accountId,
      p_user: ctx.userId,
      p_title: row.title,
      p_kind: row.kind,
      p_content: row.content_text ?? undefined,
      p_payload: row.interactive_payload ?? undefined,
      p_shortcut: row.shortcut ?? undefined,
      p_attachment: columns.attachment_path
        ? {
            path: columns.attachment_path,
            kind: columns.attachment_kind,
            filename: columns.attachment_filename,
            mime: columns.attachment_mime,
            size: columns.attachment_size,
          }
        : undefined,
    })
    .single();

  if (error) return quickReplyWriteError(error);
  return NextResponse.json({ quick_reply: data }, { status: 201 });
}
