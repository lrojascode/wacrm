// POST /api/export/media — the part of the customer files to download now:
// the one not yet confirmed, or a new one with the oldest not downloaded.
// Owner only, with a recent sign-in.

import { NextResponse } from 'next/server';

import {
  requireFreshAuth,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { log } from '@/lib/observability/log';
import { openMediaExport } from '@/lib/storage/inbound-media-state';
import { mediaStore } from '@/lib/storage/media-store';
import { supabaseAdmin } from '@/lib/supabase/admin';

const PART_BYTES = 500_000_000;

export async function POST() {
  try {
    const ctx = await requireRole('owner');
    await requireFreshAuth(ctx);
    if (!mediaStore()) {
      return NextResponse.json(
        { error: 'No file store configured' },
        { status: 503 }
      );
    }
    try {
      const { data, error } = await supabaseAdmin().rpc('open_media_export', {
        p_account: ctx.accountId,
        p_actor: ctx.userId,
        p_max_bytes: PART_BYTES,
      });
      if (error) throw error;
      const part = data ? await openMediaExport(ctx.accountId) : null;
      return NextResponse.json(
        { export: part },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    } catch (error) {
      log.error('media.export_open_failed', {
        accountId: ctx.accountId,
        error,
      });
      return NextResponse.json(
        { error: 'Failed to prepare the download' },
        { status: 500 }
      );
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}
