// /api/account/inbound-media — what the files customers send take up, whether
// to keep them and what to do when the space runs out. Owner only.
//
// `accounts.save_inbound_media` (migration 111) and `media_when_full` (115)
// have no UPDATE grant for `authenticated`: this route is the way to change them.

import { NextResponse } from 'next/server';

import { recordAudit } from '@/lib/audit/record';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { WHEN_FULL, type WhenFull } from '@/lib/media/media-state';
import { log } from '@/lib/observability/log';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { inboundMediaState } from '@/lib/storage/inbound-media-state';
import { supabaseAdmin } from '@/lib/supabase/admin';

const HEADERS = { 'Cache-Control': 'private, no-store' };

export async function GET() {
  try {
    const ctx = await requireRole('owner');
    try {
      const state = await inboundMediaState(ctx.accountId);
      return NextResponse.json(state, { headers: HEADERS });
    } catch (error) {
      log.error('media.state_failed', { accountId: ctx.accountId, error });
      return NextResponse.json(
        { error: 'Failed to load the usage' },
        { status: 500 }
      );
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PUT(request: Request) {
  try {
    const ctx = await requireRole('owner');
    const limit = checkRateLimit(
      `admin:inbound-media:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as {
      enabled?: unknown;
      whenFull?: unknown;
    } | null;
    const enabled = body?.enabled;
    const whenFull = body?.whenFull;
    const invalid = (error: string) =>
      NextResponse.json({ error }, { status: 400 });
    if (enabled === undefined && whenFull === undefined)
      return invalid("'enabled' or 'whenFull' is required");
    if (enabled !== undefined && typeof enabled !== 'boolean')
      return invalid("'enabled' must be a boolean");
    if (whenFull !== undefined && !WHEN_FULL.includes(whenFull as WhenFull))
      return invalid("'whenFull' is not a known option");

    const failed = (error: unknown) => {
      log.error('media.setting_failed', { accountId: ctx.accountId, error });
      return NextResponse.json(
        { error: 'Failed to save the setting' },
        { status: 500 }
      );
    };
    const db = supabaseAdmin(ctx.userId);
    if (whenFull !== undefined) {
      // Before the change: it decides what may be deleted.
      try {
        await recordAudit(ctx, 'media.when_full', {
          value: whenFull as WhenFull,
        });
      } catch (auditError) {
        return failed(auditError);
      }
    }
    const { error } = await db
      .from('accounts')
      .update({
        ...(enabled !== undefined && { save_inbound_media: enabled }),
        ...(whenFull !== undefined && { media_when_full: whenFull }),
      })
      .eq('id', ctx.accountId)
      .select('id')
      .single();
    if (error) return failed(error);

    if (enabled) {
      // What Meta still has. If it fails, the daily task writes it down.
      const queued = await db.rpc('queue_recent_inbound_media', {
        p_account: ctx.accountId,
      });
      if (queued.error) {
        log.error('media.sweep_failed', {
          accountId: ctx.accountId,
          error: queued.error,
        });
      }
    }

    try {
      const state = await inboundMediaState(ctx.accountId);
      return NextResponse.json(state, { headers: HEADERS });
    } catch (readError) {
      return failed(readError);
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}
