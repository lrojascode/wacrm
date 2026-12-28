// /api/account/inbound-media — what the files customers send take up, and
// whether to keep them. Owner only.
//
// `accounts.save_inbound_media` (migration 111) has no UPDATE grant for
// `authenticated`: this route is the way to change it.

import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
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
    } | null;
    const enabled = body?.enabled;
    if (typeof enabled !== 'boolean') {
      return NextResponse.json(
        { error: "'enabled' must be a boolean" },
        { status: 400 }
      );
    }

    const failed = (error: unknown) => {
      log.error('media.setting_failed', { accountId: ctx.accountId, error });
      return NextResponse.json(
        { error: 'Failed to save the setting' },
        { status: 500 }
      );
    };
    const db = supabaseAdmin(ctx.userId);
    const { error } = await db
      .from('accounts')
      .update({ save_inbound_media: enabled })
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
