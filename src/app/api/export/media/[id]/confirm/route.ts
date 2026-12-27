// POST /api/export/media/[id]/confirm — the owner says the downloaded part is
// stored somewhere safe. Owner only.

import { NextResponse } from 'next/server';

import { recordAudit } from '@/lib/audit/record';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { findMediaExport } from '@/lib/storage/inbound-media-state';
import { mediaStore } from '@/lib/storage/media-store';
import { supabaseAdmin } from '@/lib/supabase/admin';

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('owner');
    const { id } = await params;
    if (!mediaStore()) {
      return NextResponse.json(
        { error: 'No file store configured' },
        { status: 503 }
      );
    }
    if (!(await findMediaExport(ctx.accountId, id))) {
      return NextResponse.json({ error: 'Export not found' }, { status: 404 });
    }
    const { data, error } = await supabaseAdmin().rpc('confirm_media_export', {
      p_account: ctx.accountId,
      p_export: id,
    });
    if (error) throw error;
    if (data === null) {
      return NextResponse.json(
        { error: 'Download this part first' },
        { status: 409 }
      );
    }
    const files = Number(data);
    await recordAudit(ctx, 'media.export_confirmed', { export_id: id, files });
    return NextResponse.json({ files });
  } catch (err) {
    return toErrorResponse(err);
  }
}
