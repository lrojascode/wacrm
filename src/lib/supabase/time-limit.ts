// Every request to Supabase ends: with its answer, or with an error the screen
// can show next to a «Retry». Without a limit, one that is never answered
// leaves whoever waits for it loading forever.

/** Data. Above the 8 s Postgres gives a signed-in person's query, plus the network. */
export const DATA_LIMIT_MS = 20_000;
/** Session. Everything else waits behind it, and auth-js repeats a refresh for up to 30 s. */
export const AUTH_LIMIT_MS = 10_000;

/** `fetch`, ending in an `AbortError` when there is no answer within `ms`. */
export function fetchWithin(
  ms: number,
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  // Joined by hand: `AbortSignal.any` is missing in Safari before 17.4.
  const limit = new AbortController();
  const caller = init.signal;
  if (caller?.aborted) limit.abort(caller.reason);
  else
    caller?.addEventListener('abort', () => limit.abort(caller.reason), {
      once: true,
    });

  // Not cleared when the headers arrive: the body has to end in time too.
  const timer: unknown = setTimeout(() => {
    // `AbortError` by name: supabase-js repeats any other failed read.
    limit.abort(
      new DOMException(
        `Supabase did not answer within ${ms / 1000} seconds`,
        'AbortError'
      )
    );
  }, ms);
  // In Node a pending timer would keep the process alive.
  if (typeof timer === 'object') (timer as NodeJS.Timeout).unref();

  return fetch(input, { ...init, signal: limit.signal });
}

/** The `fetch` of the clients that act for a signed-in person. */
export function fetchForSession(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input);
  // Without the query: a filter can hold any text.
  const path = url.split('?', 1)[0];
  // A file takes as long as its size and the network need.
  if (path.includes('/storage/v1/')) return fetch(input, init);
  return fetchWithin(
    path.includes('/auth/v1/') ? AUTH_LIMIT_MS : DATA_LIMIT_MS,
    input,
    init
  );
}
