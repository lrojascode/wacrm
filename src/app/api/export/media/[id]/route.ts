// ============================================================
// GET  /api/export/media/[id] — one part of the customer files, as a ZIP.
// HEAD /api/export/media/[id] — whether it can be downloaded. Records nothing.
//
// Owner only, with a recent sign-in. The browser downloads it by following
// the address: everything that can be refused is refused before the first
// byte, and `delivered_at` is written only when the whole file has gone out.
// ============================================================

import { makeZip } from 'client-zip';
import { NextResponse } from 'next/server';

import { recordAudit } from '@/lib/audit/record';
import {
  ReauthRequiredError,
  requireFreshAuth,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { mediaParts } from '@/lib/export/media-zip';
import { dayKey } from '@/lib/i18n/time-zone';
import { log } from '@/lib/observability/log';
import {
  accountTimeZone,
  findMediaExport,
  mediaExportStats,
} from '@/lib/storage/inbound-media-state';
import { mediaStore } from '@/lib/storage/media-store';
import { supabaseAdmin } from '@/lib/supabase/admin';

type Context = { params: Promise<{ id: string }> };

/** Who asks and for which part, or the refusal. */
async function authorize({ params }: Context) {
  const ctx = await requireRole('owner');
  await requireFreshAuth(ctx);
  const { id } = await params;
  const store = mediaStore();
  if (!store) {
    return NextResponse.json(
      { error: 'No file store configured' },
      { status: 503 }
    );
  }
  const part = await findMediaExport(ctx.accountId, id);
  if (!part) {
    return NextResponse.json({ error: 'Export not found' }, { status: 404 });
  }
  return { ctx, id, store, part };
}

export async function HEAD(_request: Request, context: Context) {
  try {
    const allowed = await authorize(context);
    if (allowed instanceof Response) return allowed;
    return new NextResponse(null, {
      status: 204,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (err) {
    const response = toErrorResponse(err);
    // A HEAD answer has no body to carry the code.
    if (err instanceof ReauthRequiredError) {
      response.headers.set('X-Error-Code', err.code);
    }
    return response;
  }
}

export async function GET(request: Request, context: Context) {
  try {
    const allowed = await authorize(context);
    if (allowed instanceof Response) return allowed;
    const { ctx, id, store, part } = allowed;

    const zone = await accountTimeZone(ctx.accountId);
    const stats = await mediaExportStats(ctx.accountId, id);
    const day = (at: string | null) =>
      dayKey(new Date(at ?? part.createdAt), zone);
    await recordAudit(ctx, 'media.exported', {
      export_id: id,
      files: stats.files,
      bytes: stats.bytes,
    });

    // `flush` runs only when everything was read: not after a failure or a
    // cancelled download.
    const delivery = new TransformStream<Uint8Array, Uint8Array>({
      async flush() {
        const { error } = await supabaseAdmin()
          .from('media_exports')
          .update({ delivered_at: new Date().toISOString() })
          .eq('account_id', ctx.accountId)
          .eq('id', id);
        if (error) {
          log.error('media.delivery_not_recorded', {
            accountId: ctx.accountId,
            exportId: id,
            error,
          });
        }
      },
    });
    const zip = makeZip(
      mediaParts(ctx.accountId, id, store, request.signal)
    ).pipeThrough(delivery);

    return new NextResponse(zip, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="archivos-${day(stats.from)}-a-${day(stats.to)}.zip"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
