// ============================================================
// Reading our copy of a received file (migration 111).
//
// Server only: it uses the service client, so every query filters by account.
// ============================================================

import type { ByteRange } from '@/lib/media/byte-range';
import type { MediaState } from '@/lib/media/media-state';
import { supabaseAdmin } from '@/lib/supabase/admin';

import { mediaStore } from './media-store';

export const inboundPath = (accountId: string, messageId: string) =>
  `account-${accountId}/${messageId}`;

export interface StoredMedia {
  path: string;
  contentType: string;
  bytes: number;
}

/** Our copy of a received file, or null while there is none. */
export async function findStoredMedia(
  accountId: string,
  mediaId: string
): Promise<StoredMedia | null> {
  if (!mediaStore()) return null;
  const { data, error } = await supabaseAdmin()
    .from('inbound_media')
    .select('message_id, content_type, bytes')
    .eq('account_id', accountId)
    .eq('media_id', mediaId)
    .eq('status', 'stored')
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    path: inboundPath(accountId, data.message_id as string),
    contentType: data.content_type as string,
    bytes: Number(data.bytes),
  };
}

/**
 * Why there will be no copy of a file, taking every message that carries it.
 * Null while one is stored or on its way, or when none was written down.
 */
export async function findDroppedMedia(
  accountId: string,
  mediaId: string
): Promise<MediaState | null> {
  const { data, error } = await supabaseAdmin()
    .from('inbound_media')
    .select('status')
    .eq('account_id', accountId)
    .eq('media_id', mediaId);
  if (error) throw error;
  const statuses = data.map((row) => row.status as string);
  if (statuses.some((s) => s === 'stored' || s === 'pending')) return null;
  if (statuses.some((s) => s === 'releasing' || s === 'released'))
    return 'released';
  return statuses.length > 0 ? 'not_saved' : null;
}

/**
 * Address of our copy for this server to read, or null without a store. An
 * object that is missing shows when the address is read.
 */
export async function storedMediaUrl(
  media: StoredMedia
): Promise<string | null> {
  return (await mediaStore()?.signedUrl(media.path)) ?? null;
}

/** Streams the copy, or part of it. Null when the store does not have it. */
export async function openStoredMedia(
  media: StoredMedia,
  range: ByteRange | null,
  signal: AbortSignal
): Promise<Response | null> {
  return (await mediaStore()?.get(media.path, range, signal)) ?? null;
}
