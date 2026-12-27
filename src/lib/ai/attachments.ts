import type { SupabaseClient } from '@supabase/supabase-js';
import { findStoredMedia, storedMediaUrl } from '@/lib/storage/inbound-media';
import { signMedia } from '@/lib/storage/media-access';
import { mediaRef } from '@/lib/storage/media-ref';
import { decrypt } from '@/lib/whatsapp/encryption';
import { getMediaUrl } from '@/lib/whatsapp/meta-api';
import { metaMediaUrl } from '@/lib/whatsapp/meta-media-url';
import type { AiImageMediaType, ChatContentPart } from './types';

const META_MEDIA_PATH = /^\/api\/whatsapp\/media\/([a-zA-Z0-9_-]{1,128})$/;
const MAX_AI_ATTACHMENT_BYTES = 16 * 1024 * 1024;
const ATTACHMENT_TIMEOUT_MS = 7000;

interface AttachmentRow {
  content_type: string;
  media_url: string | null;
  content_text?: string | null;
}

type AttachmentPart = Exclude<ChatContentPart, { type: 'text' }>;

/** Load media referenced by an account-scoped message row. External
 * links sent through the public API are never fetched by the AI worker. */
export async function resolveAiAttachment(
  db: SupabaseClient,
  accountId: string,
  row: AttachmentRow,
  timeout?: AbortSignal
): Promise<AttachmentPart | null> {
  if (
    !row.media_url ||
    (row.content_type !== 'image' && row.content_type !== 'document')
  ) {
    return null;
  }

  const signal = timeout
    ? AbortSignal.any([timeout, AbortSignal.timeout(ATTACHMENT_TIMEOUT_MS)])
    : AbortSignal.timeout(ATTACHMENT_TIMEOUT_MS);

  try {
    const mediaId = row.media_url.match(META_MEDIA_PATH)?.[1];
    const bytes = mediaId
      ? await readMetaMedia(db, accountId, mediaId, signal)
      : await readAccountStorage(row.media_url, accountId, signal);
    if (!bytes) return null;

    if (row.content_type === 'image') {
      const mediaType = imageMediaType(bytes);
      return mediaType
        ? { type: 'image', mediaType, base64: bytes.toString('base64') }
        : null;
    }

    const pdfHeader = bytes.indexOf('%PDF-');
    if (pdfHeader < 0 || pdfHeader >= 1024) return null;
    return {
      type: 'document',
      mediaType: 'application/pdf',
      base64: bytes.toString('base64'),
      filename: pdfFilename(row.content_text),
    };
  } catch {
    // Deleted storage objects, expired Meta media and timeouts all leave
    // an unreadable attachment in the transcript instead of aborting it.
    return null;
  }
}

async function readMetaMedia(
  db: SupabaseClient,
  accountId: string,
  mediaId: string,
  signal: AbortSignal
): Promise<Buffer | null> {
  try {
    const copy = await findStoredMedia(accountId, mediaId);
    if (copy) {
      if (copy.bytes > MAX_AI_ATTACHMENT_BYTES) return null;
      const url = await storedMediaUrl(copy);
      const bytes = url ? await readBoundedBytes(new URL(url), signal) : null;
      if (bytes) return bytes;
    }
  } catch {
    // Without a readable copy, Meta may still have the file.
  }

  const { data, error } = await db
    .from('whatsapp_config')
    .select('access_token')
    .eq('account_id', accountId)
    .abortSignal(signal)
    .maybeSingle();
  if (error || !data?.access_token) return null;

  const accessToken = decrypt(data.access_token);
  const media = await getMediaUrl({ mediaId, accessToken, signal });
  const url = metaMediaUrl(media.url);
  if (!url) return null;
  return readBoundedBytes(url, signal, {
    Authorization: `Bearer ${accessToken}`,
  });
}

async function readAccountStorage(
  rawUrl: string,
  accountId: string,
  signal: AbortSignal
): Promise<Buffer | null> {
  const ref = mediaRef(rawUrl);
  if (ref?.bucket !== 'chat-media') return null;
  const [account, file, extra] = ref.path.split('/');
  if (account !== `account-${accountId}` || !file || extra !== undefined) {
    return null;
  }
  // Signing takes no signal, and it must not outlast the deadline.
  const signed = await Promise.race([signMedia(ref, 60), aborted(signal)]);
  return signed ? readBoundedBytes(new URL(signed), signal) : null;
}

function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
  });
}

async function readBoundedBytes(
  url: URL,
  signal: AbortSignal,
  headers?: HeadersInit
): Promise<Buffer | null> {
  const response = await fetch(url, {
    headers,
    signal,
    redirect: 'error',
    cache: 'no-store',
  });
  if (!response.body) return null;
  if (
    !response.ok ||
    Number(response.headers.get('content-length')) > MAX_AI_ATTACHMENT_BYTES
  ) {
    await response.body.cancel();
    return null;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return bytes > 0 ? Buffer.concat(chunks, bytes) : null;
      bytes += value.byteLength;
      if (bytes > MAX_AI_ATTACHMENT_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

function imageMediaType(bytes: Buffer): AiImageMediaType | null {
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')
    return 'image/png';
  const gif = bytes.toString('ascii', 0, 6);
  if (gif === 'GIF87a' || gif === 'GIF89a') return 'image/gif';
  if (
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function pdfFilename(caption: string | null | undefined): string {
  const name = caption?.trim();
  if (!name || name.length > 120 || !/^[^/\\\r\n]+\.pdf$/i.test(name))
    return 'document.pdf';
  return name;
}
