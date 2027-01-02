import { isUuid } from '@/lib/http/uuid';
import { after, NextResponse } from 'next/server';
import { withRoute } from '@/lib/auth/guard';
import { drainJobs } from '@/lib/jobs';
import { log } from '@/lib/observability/log';
import {
  NO_ATTACHMENT,
  releaseLibraryFile,
  resolveAttachment,
  type AttachmentColumns,
} from '@/lib/quick-replies/attachment-server';
import {
  checkFinalState,
  parseQuickReplyPatch,
} from '@/lib/quick-replies/input';
import { DELETE_MEDIA_JOB } from '@/lib/storage/delete-media';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { quickReplyInputError, quickReplyWriteError } from '../errors';

// Update / delete a single quick reply. Quick replies are account-
// shared, so every mutation is scoped by `account_id` (the service-role
// client bypasses the agent-gated RLS, so both the role check and the
// account scope are enforced here).

type Params = { params: Promise<{ id: string }> };

/** Deletes the released files now if nothing uses them; the cron is the fallback. */
function drainReleasedFiles() {
  after(async () => {
    try {
      await drainJobs({ kinds: [DELETE_MEDIA_JOB] });
    } catch (error) {
      // The files stay written down for the cron.
      log.error('jobs.drain_failed', { error });
    }
  });
}

export const PATCH = withRoute(
  { minRole: 'agent', mobile: true },
  async (ctx, request, { params }: Params) => {
    const { id } = await params;

    if (!isUuid(id))
      return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const body: unknown = await request.json().catch(() => null);
    const parsed = parseQuickReplyPatch(body);
    if (!parsed.ok) return quickReplyInputError(parsed);
    const { update } = parsed;
    const fields = body as Record<string, unknown>;
    const touchesContent =
      'kind' in fields || 'content_text' in fields || 'attachment' in fields;
    if (Object.keys(update).length === 0 && !('attachment' in fields)) {
      return NextResponse.json({ ok: true });
    }

    let columns: AttachmentColumns | null = null;
    let previousPath: string | null = null;
    if (touchesContent) {
      const { data: row, error } = await supabaseAdmin()
        .from('quick_replies')
        .select('kind, content_text, attachment_path')
        .eq('id', id)
        .eq('account_id', ctx.accountId)
        .maybeSingle();
      if (error)
        return NextResponse.json(
          { error: 'Failed to save quick reply' },
          { status: 500 }
        );
      if (!row) return NextResponse.json({ ok: true });
      previousPath = row.attachment_path;

      const kind = update.kind ?? (row.kind as 'text' | 'interactive');
      const text =
        'content_text' in update
          ? (update.content_text ?? null)
          : row.content_text;
      if (kind === 'interactive') {
        if (typeof fields.attachment === 'object' && fields.attachment !== null)
          return quickReplyInputError({
            code: 'invalid_attachment',
            error: 'interactive replies take no file',
          });
        // Only text replies carry a file: becoming interactive lets it go.
        columns = NO_ATTACHMENT;
      } else if ('attachment' in fields) {
        const resolved = await resolveAttachment(
          fields.attachment,
          ctx.accountId
        );
        if (!resolved.ok) return quickReplyInputError(resolved);
        columns = resolved.columns;
      }
      const final = checkFinalState({
        kind,
        text,
        hasAttachment: columns
          ? columns.attachment_path !== null
          : row.attachment_path !== null,
      });
      if (final) return quickReplyInputError(final);
    }

    const { error } = await supabaseAdmin()
      .from('quick_replies')
      .update({ ...update, ...(columns ?? {}) })
      .eq('id', id)
      .eq('account_id', ctx.accountId);
    if (error) return quickReplyWriteError(error);

    if (previousPath && columns && columns.attachment_path !== previousPath) {
      if (await releaseLibraryFile(ctx.accountId, previousPath))
        drainReleasedFiles();
    }
    return NextResponse.json({ ok: true });
  }
);

export const DELETE = withRoute(
  { minRole: 'agent', mobile: true },
  async (ctx, _request, { params }: Params) => {
    const { id } = await params;

    if (!isUuid(id))
      return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const { data, error } = await supabaseAdmin()
      .from('quick_replies')
      .delete()
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select('attachment_path');
    if (error)
      return NextResponse.json(
        { error: 'Failed to delete quick reply' },
        { status: 500 }
      );
    let released = false;
    for (const row of data ?? []) {
      if (row.attachment_path)
        released =
          (await releaseLibraryFile(ctx.accountId, row.attachment_path)) ||
          released;
    }
    if (released) drainReleasedFiles();
    return NextResponse.json({ ok: true });
  }
);
