import { isUuid } from '@/lib/http/uuid';
import { NextResponse } from 'next/server';
import { withRoute } from '@/lib/auth/guard';

import { addContactTagAndDispatch } from '@/lib/contacts/tag-events';
import {
  ContactTagWriteError,
  removeContactTag,
} from '@/lib/contacts/tag-write';

function tagWriteErrorResponse(error: ContactTagWriteError): NextResponse {
  return NextResponse.json({ error: error.message }, { status: error.status });
}

async function readTagId(request: Request): Promise<string | null> {
  const body = (await request.json().catch(() => null)) as {
    tag_id?: unknown;
  } | null;
  return typeof body?.tag_id === 'string' && body.tag_id.trim()
    ? body.tag_id.trim()
    : null;
}

export const POST = withRoute(
  { minRole: 'viewer', permissions: ['contacts.write'], mobile: true },
  async (ctx, request, { params }: { params: Promise<{ id: string }> }) => {
    try {
      const { id: contactId } = await params;
      if (!isUuid(contactId))
        return NextResponse.json(
          { error: 'Contact not found' },
          { status: 404 }
        );
      const tagId = await readTagId(request);
      if (!tagId) {
        return NextResponse.json({ error: 'tag_id required' }, { status: 400 });
      }

      const result = await addContactTagAndDispatch({
        db: ctx.supabase,
        accountId: ctx.accountId,
        contactId,
        tagId,
      });

      return NextResponse.json({ ok: true, ...result });
    } catch (error) {
      if (error instanceof ContactTagWriteError) {
        return tagWriteErrorResponse(error);
      }
      throw error;
    }
  }
);

export const DELETE = withRoute(
  { minRole: 'viewer', permissions: ['contacts.write'], mobile: true },
  async (ctx, request, { params }: { params: Promise<{ id: string }> }) => {
    try {
      const { id: contactId } = await params;
      if (!isUuid(contactId))
        return NextResponse.json(
          { error: 'Contact not found' },
          { status: 404 }
        );
      const tagId = await readTagId(request);
      if (!tagId) {
        return NextResponse.json({ error: 'tag_id required' }, { status: 400 });
      }

      await removeContactTag(ctx.supabase, {
        accountId: ctx.accountId,
        contactId,
        tagId,
      });

      return NextResponse.json({ ok: true });
    } catch (error) {
      if (error instanceof ContactTagWriteError) {
        return tagWriteErrorResponse(error);
      }
      throw error;
    }
  }
);
