// Server only: it reads Storage with the service role.
import { isUuid } from '@/lib/http/uuid';
import { supabaseAdmin } from '@/lib/supabase/admin';

import { mediaRef, type MediaRef } from './media-ref';

/** Storage could not answer, so nothing was sent: it can be repeated. */
export class MediaUnavailableError extends Error {
  readonly notSent = true;
  constructor() {
    super('Media storage unavailable');
    this.name = 'MediaUnavailableError';
  }
}

/** The folder is the account's, or that of one of its people (before 020). */
export async function ownsMedia(
  ref: MediaRef,
  accountId: string
): Promise<boolean> {
  const folder = ref.path.split('/')[0];
  if (folder === `account-${accountId}`) return true;
  if (ref.bucket !== 'flow-media' || !isUuid(folder)) return false;
  const { data, error } = await supabaseAdmin()
    .from('profiles')
    .select('user_id')
    .eq('user_id', folder)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw new MediaUnavailableError();
  return data !== null;
}

// The client puts the path in a URL as it comes.
const inUrl = (path: string) => path.replace(/[%?# ]/g, encodeURIComponent);

/** Null when the object does not exist. Throws MediaUnavailableError if Storage fails. */
async function fromStorage<T>(
  request: PromiseLike<{ data: T | null; error: unknown }>
): Promise<T | null> {
  const { data, error } = await Promise.resolve(request).catch(
    (cause: unknown) => ({ data: null, error: cause })
  );
  if (data) return data;
  const failure = error as { status?: number; statusCode?: string } | null;
  if (failure?.status === 404 || failure?.statusCode === '404') return null;
  throw new MediaUnavailableError();
}

/** A temporary address of the object; null when it does not exist. */
export async function signMedia(
  ref: MediaRef,
  seconds: number
): Promise<string | null> {
  const data = await fromStorage(
    supabaseAdmin()
      .storage.from(ref.bucket)
      .createSignedUrl(inUrl(ref.path), seconds)
  );
  return data?.signedUrl ?? null;
}

/** Type and size of the object; null when it does not exist. */
export async function mediaInfo(
  ref: MediaRef
): Promise<{ contentType?: string; size?: number } | null> {
  return fromStorage(
    supabaseAdmin().storage.from(ref.bucket).info(inUrl(ref.path))
  );
}

const MAX_LINKS = 500;
const links = new Map<string, { url: string; expiresAt: number }>();

/** Address Meta can download from. One that is not ours is returned as is. */
export async function metaLink(
  url: string,
  accountId: string,
  seconds = 86_400
): Promise<string> {
  const ref = mediaRef(url);
  if (!ref) return url;

  const key = JSON.stringify([accountId, ref.bucket, ref.path, seconds]);
  const kept = links.get(key);
  if (kept && kept.expiresAt - Date.now() > seconds * 500) return kept.url;

  const startedAt = Date.now();
  const signed = (await ownsMedia(ref, accountId))
    ? await signMedia(ref, seconds)
    : null;
  if (!signed) throw new Error('Media file not found');

  links.delete(key);
  if (links.size >= MAX_LINKS) links.delete(links.keys().next().value!);
  links.set(key, { url: signed, expiresAt: startedAt + seconds * 1000 });
  return signed;
}
