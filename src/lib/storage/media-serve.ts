// Server only: what the two routes that hand out the team's files share.
import { mediaInfo, ownsMedia, signMedia } from './media-access';
import { mediaRef, type MediaRef } from './media-ref';

/** Long enough to start a download; the browser keeps the redirect less. */
const LINK_SECONDS = 900;

export const NO_STORE = { 'Cache-Control': 'private, no-store' };

/** The file of the account that the address names; null for anything else. */
async function ownFile(
  request: Request,
  accountId: string
): Promise<MediaRef | null> {
  // From the address as it came: `mediaRef` decodes it, and only once.
  const { pathname } = new URL(request.url);
  const ref = mediaRef(pathname.replace(/^\/api\/v1\//, '/api/'));
  return ref && (await ownsMedia(ref, accountId)) ? ref : null;
}

/** 302 to a temporary link; null when there is no such file of the account. */
export async function mediaRedirect(
  request: Request,
  accountId: string
): Promise<Response | null> {
  const ref = await ownFile(request, accountId);
  const signed = ref && (await signMedia(ref, LINK_SECONDS));
  if (!signed) return null;

  const target = new URL(signed);
  // Storage answers with an attachment of this name.
  const download = new URL(request.url).searchParams.get('download');
  if (download) target.searchParams.set('download', download);
  return new Response(null, {
    status: 302,
    headers: {
      Location: target.toString(),
      'Cache-Control': 'private, max-age=300',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

/** The same file described, without a link; null when there is none. */
export async function mediaHead(
  request: Request,
  accountId: string
): Promise<Response | null> {
  const ref = await ownFile(request, accountId);
  const info = ref && (await mediaInfo(ref));
  if (!info) return null;
  return new Response(null, {
    headers: {
      ...NO_STORE,
      'Content-Type': info.contentType ?? 'application/octet-stream',
      ...(info.size !== undefined && { 'Content-Length': String(info.size) }),
    },
  });
}

/** Only an answer that says for how long it may be kept is kept. */
export function uncached<A extends unknown[]>(
  handler: (request: Request, ...args: A) => Promise<Response>
): (request: Request, ...args: A) => Promise<Response> {
  return async (request, ...args) => {
    const response = await handler(request, ...args);
    if (!response.headers.has('cache-control'))
      response.headers.set('Cache-Control', NO_STORE['Cache-Control']);
    return response;
  };
}
