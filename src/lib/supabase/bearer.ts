const MAX_AUTHORIZATION_LENGTH = 8192;
const BEARER_JWT =
  /^Bearer +([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i;

/** Lee la credencial candidata. Supabase decide si la sesión es válida. */
export function readBearerToken(request: Request): string | null {
  const authorization = request.headers.get('authorization');
  if (!authorization || authorization.length > MAX_AUTHORIZATION_LENGTH)
    return null;
  return BEARER_JWT.exec(authorization)?.[1] ?? null;
}
