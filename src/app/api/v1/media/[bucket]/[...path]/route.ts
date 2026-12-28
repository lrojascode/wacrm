// ============================================================
// GET /api/v1/media/{bucket}/{path} — a file of a message, a quote or
// the catalogue (scope: messages:read). Answers 302 to a temporary link.
//
// A foreign, unknown or malformed address → the same 404.
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { MediaUnavailableError } from '@/lib/storage/media-access';
import { mediaRedirect, uncached } from '@/lib/storage/media-serve';

export const GET = uncached(async (request: Request) => {
  try {
    const ctx = await requireApiKey(request, 'messages:read');
    return (
      (await mediaRedirect(request, ctx.accountId)) ??
      fail('not_found', 'File not found', 404)
    );
  } catch (error) {
    if (error instanceof MediaUnavailableError) {
      return fail('internal', 'Media storage unavailable', 503);
    }
    return toApiErrorResponse(error);
  }
});
