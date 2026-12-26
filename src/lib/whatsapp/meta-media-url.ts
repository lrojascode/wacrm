/** Where Meta serves files from. The token of a company only goes there. */

const META_MEDIA_HOST =
  /(?:^|\.)(?:facebook\.com|fbsbx\.com|fbcdn\.net|whatsapp\.net)$/;

/** The URL, if it is plain https on one of Meta's file servers; otherwise null. */
export function metaMediaUrl(raw: string, base?: string | URL): URL | null {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return null;
  }
  const plain =
    url.protocol === 'https:' && !url.username && !url.password && !url.port;
  return plain && META_MEDIA_HOST.test(url.hostname) ? url : null;
}
