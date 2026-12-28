// Which file of ours a stored address names. No server dependencies: the
// browser imports it too.

export type PrivateBucket = 'chat-media' | 'flow-media';
export interface MediaRef {
  bucket: PrivateBucket;
  path: string;
}

const BUCKETS: readonly string[] = [
  'chat-media',
  'flow-media',
] satisfies PrivateBucket[];

// A segment with one of these would name another file once it is in a URL.
const UNSAFE_SEGMENT = /[/\\\u0000-\u001f\u007f]/;

/** What follows `<base><route>` in the address; null when it is elsewhere. */
function after(
  url: string,
  base: string | undefined,
  route: string
): string | null {
  const parts = /^([a-z][a-z0-9+.-]*:\/\/[^/\\]+)(\/.*)$/i.exec(url);
  if (!base || !parts || parts[1].includes('@')) return null;
  try {
    const own = new URL(base);
    if (new URL(parts[1]).origin !== own.origin) return null;
    const prefix = `${own.pathname.replace(/\/$/, '')}${route}`;
    return parts[2].startsWith(prefix) ? parts[2].slice(prefix.length) : null;
  } catch {
    return null;
  }
}

/** The file of ours that a stored address names; null for anything else. */
export function mediaRef(url: string): MediaRef | null {
  const address = url.split(/[?#]/, 1)[0];
  const rest = address.startsWith('/api/media/')
    ? address.slice('/api/media/'.length)
    : (after(
        address,
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        '/storage/v1/object/public/'
      ) ?? after(address, process.env.NEXT_PUBLIC_SITE_URL, '/api/v1/media/'));
  if (rest === null) return null;

  const [bucket, ...encoded] = rest.split('/');
  if (!BUCKETS.includes(bucket) || encoded.length < 2) return null;
  let segments: string[];
  try {
    segments = encoded.map((segment) => decodeURIComponent(segment));
  } catch {
    return null;
  }
  const bad = (s: string) =>
    s === '' || s === '.' || s === '..' || UNSAFE_SEGMENT.test(s);
  if (segments.some(bad)) return null;
  return { bucket: bucket as PrivateBucket, path: segments.join('/') };
}

/** The same for a path in a bucket. */
export function mediaPath(bucket: PrivateBucket, path: string): string {
  return `/api/media/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/** What the browser asks for. An address that is not ours is returned as is. */
export function mediaSrc(url: string): string {
  const ref = mediaRef(url);
  return ref ? mediaPath(ref.bucket, ref.path) : url;
}
