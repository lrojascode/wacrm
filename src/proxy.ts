import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { DEFAULT_SIGNED_IN_PATH, sanitizeNextPath } from '@/lib/auth/next-path';
import { isRetryableAuthFailure } from '@/lib/auth/session-failure';
import { readBearerToken } from '@/lib/supabase/bearer';

/** How long a page may wait for the session check before it is served anyway. */
const SESSION_LIMIT_MS = 5_000;

export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const whatsappNeedsSession =
    request.nextUrl.pathname.startsWith('/api/whatsapp/') &&
    !request.nextUrl.pathname.includes('/webhook');

  if (whatsappNeedsSession && readBearerToken(request)) {
    const project = new URL(supabaseUrl).hostname.split('.')[0];
    const sessionCookie = `sb-${project}-auth-token`;
    // Supabase divide las cookies largas en fragmentos numerados.
    const hasSessionCookie = request.cookies
      .getAll()
      .some(
        ({ name }) => name.replace(/\.(0|[1-9]\d*)$/, '') === sessionCookie
      );
    if (!hasSessionCookie) return supabaseResponse;
  }

  // One limit for the whole check. auth-js repeats a failed token refresh for
  // up to 30 s, so a limit per request would not be enough; and once it is over
  // no refresh may finish, because its cookies would have no response to go in.
  const limit = new AbortController();

  const supabase = createServerClient(
    supabaseUrl,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: {
        fetch: (input, init) => fetch(input, { ...init, signal: limit.signal }),
      },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  let timer: ReturnType<typeof setTimeout> | undefined;
  const noAnswer = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      limit.abort(
        new DOMException('The session check took too long', 'AbortError')
      );
      resolve(null);
    }, SESSION_LIMIT_MS);
  });
  const answer = await Promise.race([
    supabase.auth
      .getUser()
      .catch((error: unknown) => ({ data: { user: null }, error })),
    noAnswer,
  ]);
  clearTimeout(timer);

  const user = answer?.data.user ?? null;
  // Supabase did not say whether there is a session. That is not "signed out":
  // see the two uses below.
  const unknown =
    !user && (answer === null || isRetryableAuthFailure(answer.error));

  // getUser() transparently refreshes an expired access token, which
  // ROTATES the refresh token and writes the new cookies onto
  // `supabaseResponse` via setAll() above. Any response we return in
  // place of `supabaseResponse` (every redirect / JSON branch below)
  // is a fresh object that does NOT carry those Set-Cookie headers, so
  // the rotated token never reaches the browser. The next request then
  // replays the old, now-consumed refresh token, the refresh fails, and
  // the session wedges — the user gets a broken reload after idling and
  // can only recover by manually clearing cookies (issue #288). Copy the
  // refreshed cookies onto whatever response we hand back to fix that.
  const withRefreshedCookies = <T extends NextResponse>(response: T): T => {
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      response.cookies.set(cookie);
    });
    return response;
  };

  // The inbox moved from `/inbox?c=<id>` to `/inbox/<id>` (P0-BUG-04),
  // so the open conversation is a location rather than component state
  // and the browser's Back button behaves. Old links are still out
  // there — pasted into chats, bookmarked, sitting in an open tab's
  // recent-conversations list — so they keep working.
  //
  // Done here rather than with `redirects()` in next.config because
  // that helper appends any query param it did not consume to the
  // destination, producing `/inbox/<id>?c=<id>`: the right page with a
  // redundant parameter stuck in the address bar. Building the URL by
  // hand drops it, and makes the rule unit-testable.
  if (request.nextUrl.pathname === '/inbox') {
    const legacyId = request.nextUrl.searchParams.get('c');
    if (legacyId) {
      const url = request.nextUrl.clone();
      url.pathname = `/inbox/${encodeURIComponent(legacyId)}`;
      url.search = '';
      // 308, not 307: the move is permanent and the method must survive.
      return withRefreshedCookies(NextResponse.redirect(url, 308));
    }
  }

  // Auth pages - redirect to dashboard if already logged in.
  // Exception: when an invite token is in the query string we
  // send the already-signed-in user to /join/<token> instead so
  // they can accept the invitation in one click. Without this,
  // a forwarded invite link to someone who's already signed in
  // would silently drop them on /dashboard.
  if (
    user &&
    (request.nextUrl.pathname === '/login' ||
      request.nextUrl.pathname === '/signup' ||
      request.nextUrl.pathname === '/forgot-password')
  ) {
    const url = request.nextUrl.clone();
    const inviteToken = request.nextUrl.searchParams.get('invite');
    if (
      inviteToken &&
      (request.nextUrl.pathname === '/login' ||
        request.nextUrl.pathname === '/signup')
    ) {
      url.pathname = `/join/${encodeURIComponent(inviteToken)}`;
      url.search = '';
    } else {
      // Honour `?next=` before falling back to the dashboard.
      //
      // This branch is the second half of the reported bug. When a
      // transient auth blip sent the shell to /login, the session
      // cookie was often still valid — so this rule fired, wiped the
      // query string, and deposited the user on /dashboard. From the
      // outside that looks exactly like "the app threw me back to the
      // start", with no sign that a sign-out was ever involved.
      //
      // sanitizeNextPath rejects anything that is not a path-absolute
      // in-app destination, so this cannot be turned into an open
      // redirect by anyone who can get a user to click a /login link.
      const next = sanitizeNextPath(request.nextUrl.searchParams.get('next'));
      if (next) {
        const target = new URL(next, request.nextUrl.origin);
        url.pathname = target.pathname;
        url.search = target.search;
        url.hash = target.hash;
      } else {
        url.pathname = DEFAULT_SIGNED_IN_PATH;
        url.search = '';
      }
    }
    return withRefreshedCookies(NextResponse.redirect(url));
  }

  // Protected pages - redirect to login if not authenticated
  const protectedPaths = [
    '/dashboard',
    '/inbox',
    '/contacts',
    '/pipelines',
    '/broadcasts',
    '/automations',
    '/settings',
  ];

  // Signed in, but the address was never verified (P0-SEC-08).
  //
  // This is an OPTIMISTIC check, in the sense Next's own auth guide
  // uses: it exists so the person lands somewhere that explains the
  // problem instead of on a dashboard that 403s every request. The
  // enforcement is `getCurrentAccount` (src/lib/auth/account.ts),
  // which every API route reaches through requireRole/withRoute —
  // the docs are explicit that the proxy must not be the authorisation
  // layer, and anyone calling the API directly never passes here.
  //
  // Free to evaluate: `user` is already loaded above for the session
  // check, so this adds no round trip.
  if (
    user &&
    !user.email_confirmed_at &&
    protectedPaths.some((path) => request.nextUrl.pathname.startsWith(path))
  ) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = '?verify=1';
    return withRefreshedCookies(NextResponse.redirect(url));
  }

  // Without an answer the page is served: it holds no data of its own, the
  // browser asks for it and RLS and `getCurrentAccount` decide. Sending the
  // person to /login would lose their place over an outage.
  if (
    !user &&
    !unknown &&
    protectedPaths.some((path) => request.nextUrl.pathname.startsWith(path))
  ) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    // Remember the destination so signing in returns them to it. The
    // previous version only replaced the pathname, which left the
    // original query string dangling on /login (a request for
    // /inbox?c=<id> became /login?c=<id>) — meaningless to the login
    // page, and the conversation was lost either way.
    const next = sanitizeNextPath(
      `${request.nextUrl.pathname}${request.nextUrl.search}`
    );
    url.search = next ? `?next=${encodeURIComponent(next)}` : '';
    return withRefreshedCookies(NextResponse.redirect(url));
  }

  // API routes that need auth (not webhooks)
  if (!user && whatsappNeedsSession) {
    if (unknown) {
      return withRefreshedCookies(
        NextResponse.json({ error: 'Service unavailable' }, { status: 503 })
      );
    }
    return withRefreshedCookies(
      NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    );
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    // The health checks answer without Supabase: a session lookup here would
    // hold them while it is down.
    //
    // Nor do the pages Next fetches ahead for each link in sight: they were
    // some 30 session lookups per page opened. What comes back has no data,
    // and opening the link does come through here.
    {
      source:
        '/((?!api(?:/|$)|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
      missing: [{ type: 'header', key: 'next-router-prefetch' }],
    },
    // The API always does, whatever headers the request carries.
    '/(api(?!/health(?:/(?!notices)|$)|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$)(?:/.*)?)',
  ],
};
