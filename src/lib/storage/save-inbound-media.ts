// ============================================================
// Copying the files customers send, which Meta keeps only for days.
//
// The database writes down each one, with its job, in the transaction that
// saves the message (migration 111). Space is reserved before uploading, so
// what is kept never goes over the cap.
// ============================================================

import { createWriteStream, openAsBlob } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';

import { PermanentJobError, registerHandler } from '@/lib/jobs';
import type { JobContext } from '@/lib/jobs/types';
import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { decrypt } from '@/lib/whatsapp/encryption';
import { downloadMedia, getMediaUrl } from '@/lib/whatsapp/meta-api';
import { MediaTooLargeError } from '@/lib/whatsapp/meta-api-request';

import { inboundPath } from './inbound-media';
import { mediaLimitBytes, mediaStore, type MediaStore } from './media-store';

/** Written by `queue_inbound_media` and `release_inbound_media` in migration 111. */
export const SAVE_MEDIA_JOB = 'media.save';
export const DELETE_INBOUND_MEDIA_JOB = 'media.delete';
/** Written by `free_inbound_media` and `retry_inbound_media` in migration 115. */
export const FREE_MEDIA_JOB = 'media.free';

const MAX_BYTES = 100 * 1024 * 1024;
const GIVE_UP_AFTER_MS = 8 * 24 * 60 * 60_000;
const MINUTE = 60_000;
const BACKOFF_MS = [
  MINUTE,
  5 * MINUTE,
  30 * MINUTE,
  120 * MINUTE,
  360 * MINUTE,
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Copy {
  media_id: string;
  status: string;
  message: { created_at: string };
}

async function saveMedia(
  { message }: { message: string },
  job: JobContext
): Promise<void> {
  const store = mediaStore();
  if (!store) throw new Error('Media store not configured');
  const { accountId } = job;
  const db = supabaseAdmin();

  const { data, error } = await db
    .from('inbound_media')
    .select('media_id, status, message:messages(created_at)')
    .eq('message_id', message)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw error;
  // The message was deleted.
  if (!data) return store.delete(inboundPath(accountId, message), job.signal);
  const copy = data as unknown as Copy;
  if (copy.status !== 'pending') return;

  const close = async (status: 'too_large' | 'expired') => {
    const { error } = await db
      .from('inbound_media')
      .update({ status, bytes: null })
      .eq('message_id', message)
      .eq('account_id', accountId);
    if (error) throw error;
  };

  if (Date.now() - Date.parse(copy.message.created_at) > GIVE_UP_AFTER_MS) {
    // An upload that was never written down would stay, outside the cap.
    await store.delete(inboundPath(accountId, message), job.signal);
    await close('expired');
    log.warn('media.expired', { accountId, messageId: message });
    return;
  }

  try {
    await copyFile(store, copy.media_id, message, job);
  } catch (error) {
    if (!(error instanceof MediaTooLargeError)) throw error;
    await close('too_large');
  }
}

/** False when there is nothing left to upload: it does not fit, or it is gone. */
async function reserve(
  accountId: string,
  message: string,
  bytes: number
): Promise<boolean> {
  const { data, error } = await supabaseAdmin().rpc('reserve_inbound_media', {
    p_account: accountId,
    p_message: message,
    p_bytes: bytes,
    p_total: mediaLimitBytes(),
  });
  if (error) throw error;
  if (data === 'ok') return true;
  // Older files are being removed to make room: try again shortly.
  if (data === 'wait') throw new Error('Media space is being freed');
  if (data === 'full') log.warn('media.full', { accountId, bytes });
  else if (data !== 'gone')
    throw new Error('Unexpected answer reserving media space');
  return false;
}

async function copyFile(
  store: MediaStore,
  mediaId: string,
  message: string,
  job: JobContext
): Promise<void> {
  const { accountId, signal } = job;
  const db = supabaseAdmin();

  const { data: config, error: configError } = await db
    .from('whatsapp_config')
    .select('access_token')
    .eq('account_id', accountId)
    .maybeSingle();
  if (configError) throw configError;
  if (!config?.access_token) throw new Error('WhatsApp not configured');
  const accessToken = decrypt(config.access_token);

  const media = await getMediaUrl({ mediaId, accessToken, signal });
  if (media.size !== null) {
    if (media.size > MAX_BYTES) throw new MediaTooLargeError();
    if (!(await reserve(accountId, message, media.size))) return;
  }

  const download = await downloadMedia({
    downloadUrl: media.url,
    accessToken,
    total: media.size,
  });
  // Through disk: two files of 100 MB are too much to hold in memory.
  const dir = await mkdtemp(join(tmpdir(), 'wacrm-media-'));
  try {
    const file = join(dir, 'file');
    await pipeline(
      Readable.fromWeb(download.body as NodeReadableStream),
      createWriteStream(file),
      { signal }
    );
    const { size } = await stat(file);
    if (size === 0 || (media.size !== null && size !== media.size)) {
      throw new Error('Downloaded size does not match the file');
    }
    if (media.size === null && !(await reserve(accountId, message, size)))
      return;

    const path = inboundPath(accountId, message);
    await store.put(
      path,
      await openAsBlob(file, { type: 'application/octet-stream' }),
      signal
    );

    const contentType =
      download.contentType === 'application/octet-stream'
        ? media.mimeType || download.contentType
        : download.contentType;
    const { data, error } = await db
      .from('inbound_media')
      .update({
        status: 'stored',
        content_type: contentType,
        bytes: size,
        stored_at: new Date().toISOString(),
      })
      .eq('message_id', message)
      .eq('account_id', accountId)
      .select('message_id');
    if (error) throw error;
    // The chat was deleted while uploading.
    if (data.length === 0) await store.delete(path, signal);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

registerHandler<{ message: string }>(SAVE_MEDIA_JOB, saveMedia, {
  concurrency: 2,
  perAccount: 1,
  timeoutMs: 3 * MINUTE,
  // The message reaches 8 days before the last attempt, so no row stays open.
  maxAttempts: 40,
  backoffMs: BACKOFF_MS,
});

registerHandler<{ message: string } | null>(
  DELETE_INBOUND_MEDIA_JOB,
  async (payload, job) => {
    const message = payload?.message;
    if (typeof message !== 'string' || !UUID.test(message))
      throw new PermanentJobError('Invalid message id');
    const store = mediaStore();
    if (!store) throw new Error('Media store not configured');
    await store.delete(inboundPath(job.accountId, message), job.signal);
  },
  { concurrency: 4, perAccount: 2, maxAttempts: 12, backoffMs: BACKOFF_MS }
);

registerHandler<{ message: string } | null>(
  FREE_MEDIA_JOB,
  async (payload, job) => {
    const message = payload?.message;
    if (typeof message !== 'string' || !UUID.test(message))
      throw new PermanentJobError('Invalid message id');
    const db = supabaseAdmin();
    const { data, error } = await db
      .from('inbound_media')
      .select('status')
      .eq('message_id', message)
      .eq('account_id', job.accountId)
      .maybeSingle();
    if (error) throw error;
    if (data?.status !== 'releasing') return;
    const store = mediaStore();
    if (!store) throw new Error('Media store not configured');
    // The object first: it takes up space until it is gone.
    await store.delete(inboundPath(job.accountId, message), job.signal);
    const released = await db
      .from('inbound_media')
      .update({ status: 'released', released_at: new Date().toISOString() })
      .eq('message_id', message)
      .eq('account_id', job.accountId)
      .eq('status', 'releasing');
    if (released.error) throw released.error;
  },
  { concurrency: 4, perAccount: 2, maxAttempts: 12, backoffMs: BACKOFF_MS }
);
