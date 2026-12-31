/**
 * Is this failure "the network let us down" rather than "the server
 * says you are not signed in"?
 *
 * Only the second justifies ending the session. auth-js marks the first
 * kind with `AuthRetryableFetchError`, and its own refresh path makes
 * exactly this distinction — see the comment at GoTrueClient
 * `_recoverAndRefresh`, which refuses to drop a session on a retryable
 * error. Anything without a definite HTTP status is treated as
 * transport, which is the conservative reading.
 */
export function isRetryableAuthFailure(error: unknown): boolean {
  if (!error) return false;
  const err = error as { name?: string; status?: number };
  if (err.name === 'AuthRetryableFetchError') return true;
  if (typeof err.status !== 'number') return true;
  // 5xx is the server failing, not the caller being unauthenticated.
  return err.status >= 500;
}
