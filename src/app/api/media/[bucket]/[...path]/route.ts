// The team's files of `chat-media` and `flow-media`, for whoever is signed in
// to the account that owns them. Any member: the catalogue, templates and
// quotes use them.
import { NextResponse } from 'next/server';
import { withRoute } from '@/lib/auth/guard';
import { MediaUnavailableError } from '@/lib/storage/media-access';
import {
  mediaHead,
  mediaRedirect,
  NO_STORE,
  uncached,
} from '@/lib/storage/media-serve';

const failed = (error: string, status: number) =>
  NextResponse.json({ error }, { status, headers: NO_STORE });

const serve = (answer: typeof mediaRedirect) =>
  uncached(
    withRoute({ minRole: 'viewer', mobile: true }, async (ctx, request) => {
      try {
        return (
          (await answer(request, ctx.accountId)) ??
          failed('File not found', 404)
        );
      } catch (error) {
        if (!(error instanceof MediaUnavailableError)) throw error;
        return failed('Media storage unavailable', 503);
      }
    })
  );

export const GET = serve(mediaRedirect);
export const HEAD = serve(mediaHead);
