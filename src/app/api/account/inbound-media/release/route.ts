// POST /api/account/inbound-media/release — removes from the store the files
// already confirmed as downloaded. Nothing else can be removed by hand.
// Owner only, with a recent sign-in.

import { NextResponse } from 'next/server';

import { recordAudit } from '@/lib/audit/record';
import {
  requireFreshAuth,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { log } from '@/lib/observability/log';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { inboundMediaState } from '@/lib/storage/inbound-media-state';
import { mediaStore } from '@/lib/storage/media-store';
import { supabaseAdmin } from '@/lib/supabase/admin';

export async function POST() {
  try {
    const ctx = await requireRole('owner');
    await requireFreshAuth(ctx);
    const limit = checkRateLimit(
      `admin:media-release:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    if (!mediaStore()) {
      return NextResponse.json(
        { error: 'No file store configured' },
        { status: 503 }
      );
    }
    try {
      const { data, error } = await supabaseAdmin()
        .rpc('free_inbound_media', {
          p_account: ctx.accountId,
          p_bytes: null,
          p_only_exported: true,
        })
        .single();
      if (error) throw error;
      const freed = data as { files: number; bytes: number };
      await recordAudit(ctx, 'media.released', {
        files: Number(freed.files),
        bytes: Number(freed.bytes),
      });
      return NextResponse.json(await inboundMediaState(ctx.accountId), {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    } catch (error) {
      log.error('media.release_failed', { accountId: ctx.accountId, error });
      return NextResponse.json(
        { error: 'Failed to delete the files' },
        { status: 500 }
      );
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}
