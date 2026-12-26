import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { mediaProxyHeaders } from '@/lib/media/proxy-response-headers';
import { parseRange } from '@/lib/media/byte-range';
import {
  findStoredMedia,
  openStoredMedia,
  type StoredMedia,
} from '@/lib/storage/inbound-media';
import { log } from '@/lib/observability/log';
import { getMediaUrl, downloadMedia } from '@/lib/whatsapp/meta-api';
import {
  MediaTooLargeError,
  MetaTimeoutError,
  RangeNotSatisfiableError,
} from '@/lib/whatsapp/meta-api-request';
import { decrypt } from '@/lib/whatsapp/encryption';
import { withRoute } from '@/lib/auth/guard';

/** A store that does not start answering in this time gives way to Meta. */
const COPY_WAIT_MS = 10_000;

/** Our copy, served whole or in part. Null: ask Meta. */
async function serveCopy(
  request: Request,
  accountId: string,
  mediaId: string
): Promise<Response | null> {
  let copy: StoredMedia | null;
  try {
    copy = await findStoredMedia(accountId, mediaId);
  } catch (error) {
    log.warn('media.copy_not_read', { accountId, error });
    return null;
  }
  if (!copy) return null;

  const headers = mediaProxyHeaders(mediaId, copy.contentType);
  if (request.method === 'HEAD') return new Response(null, { headers });

  const range = request.headers.has('if-range')
    ? null
    : parseRange(request.headers.get('range'), copy.bytes);
  if (range === 'unsatisfiable') {
    return new Response(null, {
      status: 416,
      headers: {
        'Cache-Control': 'private, no-store',
        'Content-Range': `bytes */${copy.bytes}`,
      },
    });
  }

  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), COPY_WAIT_MS);
  let stored: Response | null;
  try {
    stored = await openStoredMedia(
      copy,
      range,
      AbortSignal.any([request.signal, late.signal])
    );
  } catch (error) {
    log.warn('media.copy_not_read', { accountId, error });
    return null;
  } finally {
    clearTimeout(timer);
  }
  if (!stored) return null;

  // A store that sent the whole file is answered as such.
  const part = stored.status === 206 ? range : null;
  return new Response(stored.body, {
    status: part ? 206 : 200,
    headers: {
      ...headers,
      'Content-Length': String(part ? part.end - part.start + 1 : copy.bytes),
      ...(part && {
        'Content-Range': `bytes ${part.start}-${part.end}/${copy.bytes}`,
      }),
    },
  });
}

// A viewer can read inbox media. Check the stored attachment first because
// multiple CRM accounts can use Meta credentials with access to the same WABA.
export const GET = withRoute(
  { minRole: 'viewer', permissions: ['conversations.read'] },
  async (
    ctx,
    request,
    { params }: { params: Promise<{ mediaId: string }> }
  ) => {
    const { supabase, accountId } = ctx;
    try {
      const { mediaId } = await params;

      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(mediaId)) {
        return NextResponse.json(
          { error: 'Invalid media ID' },
          { status: 400 }
        );
      }

      const { data: attachment, error: attachmentError } = await supabase
        .from('messages')
        .select('id, conversations!inner(account_id)')
        .eq('media_url', `/api/whatsapp/media/${mediaId}`)
        .like('media_url', '/api/whatsapp/media/%')
        .eq('conversations.account_id', accountId)
        .limit(1)
        .maybeSingle();

      if (attachmentError) throw attachmentError;
      if (!attachment) {
        return NextResponse.json(
          { error: 'Attachment not found' },
          { status: 404 }
        );
      }

      // Our copy first: it outlives Meta's, and a disconnected line.
      const copy = await serveCopy(request, accountId, mediaId);
      if (copy) return copy;

      // Fetch and decrypt WhatsApp config
      const { data: config, error: configError } = await supabaseAdmin()
        .from('whatsapp_config')
        .select('*')
        .eq('account_id', accountId)
        .single();

      if (configError || !config) {
        return NextResponse.json(
          { error: 'WhatsApp not configured' },
          { status: 400 }
        );
      }

      const accessToken = decrypt(config.access_token);

      const mediaInfo = await getMediaUrl({ mediaId, accessToken });

      // Historical document rows have opaque URLs and may have a caption
      // instead of a filename. The inbox can check MIME without fetching
      // the binary until the attachment is opened.
      if (request.method === 'HEAD') {
        return new Response(null, {
          headers: mediaProxyHeaders(mediaId, mediaInfo.mimeType),
        });
      }

      const { body, contentType, size, range } = await downloadMedia({
        downloadUrl: mediaInfo.url,
        accessToken,
        // `If-Range` names a version of the file, and we give none to compare.
        range: request.headers.has('if-range')
          ? null
          : request.headers.get('range'),
        total: mediaInfo.size,
      });

      const resolvedType =
        contentType === 'application/octet-stream'
          ? mediaInfo.mimeType || contentType
          : contentType;

      // Streamed: the file never sits whole in this process's memory.
      return new Response(body, {
        status: range ? 206 : 200,
        headers: {
          ...mediaProxyHeaders(mediaId, resolvedType),
          ...(size === null ? {} : { 'Content-Length': String(size) }),
          ...(range && {
            'Content-Range': `bytes ${range.start}-${range.end}/${range.total}`,
          }),
        },
      });
    } catch (error) {
      if (error instanceof RangeNotSatisfiableError) {
        return new Response(null, {
          status: 416,
          headers: {
            'Cache-Control': 'private, no-store',
            ...(error.total !== null && {
              'Content-Range': `bytes */${error.total}`,
            }),
          },
        });
      }
      console.error('Error in WhatsApp media GET:', error);
      const status =
        error instanceof MediaTooLargeError
          ? 413
          : error instanceof MetaTimeoutError
            ? 504
            : 500;
      return NextResponse.json({ error: 'Failed to fetch media' }, { status });
    }
  }
);

export const HEAD = GET;
