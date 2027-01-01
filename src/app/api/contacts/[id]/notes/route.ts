import { after, NextResponse } from 'next/server';
import { withRoute } from '@/lib/auth/guard';
import { isUuid } from '@/lib/http/uuid';
import {
  MAX_MENTIONS_PER_NOTE,
  NOTE_MAX_LENGTH,
  mentionedUserIds,
} from '@/lib/notes/mentions';
import { log } from '@/lib/observability/log';
import { sendAccountPush } from '@/lib/push/deliver';
import { supabaseAdmin } from '@/lib/supabase/admin';

const NOTE_COLUMNS = 'id, contact_id, user_id, note_text, created_at';

export const POST = withRoute(
  {
    minRole: 'agent',
    permissions: ['contacts.read', 'contacts.write'],
    mobile: true,
  },
  async (ctx, request, context: { params: Promise<{ id: string }> }) => {
    const { id: contactId } = await context.params;
    if (!isUuid(contactId))
      return NextResponse.json({ error: 'contact_not_found' }, { status: 404 });

    const body = (await request.json().catch(() => null)) as {
      text?: unknown;
    } | null;
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > NOTE_MAX_LENGTH)
      return NextResponse.json({ error: 'invalid_note' }, { status: 400 });

    const mentioned = mentionedUserIds(text);
    if (mentioned.length > MAX_MENTIONS_PER_NOTE)
      return NextResponse.json(
        { error: 'too_many_mentions', limit: MAX_MENTIONS_PER_NOTE },
        { status: 422 }
      );

    // Con la sesión de quien escribe: un contacto de otra empresa no existe para ella.
    const { data: contact, error: contactError } = await ctx.supabase
      .from('contacts')
      .select('id')
      .eq('account_id', ctx.accountId)
      .eq('id', contactId)
      .maybeSingle();
    if (contactError)
      return NextResponse.json({ error: 'note_not_saved' }, { status: 500 });
    if (!contact)
      return NextResponse.json({ error: 'contact_not_found' }, { status: 404 });

    const { data: note, error: noteError } = await ctx.supabase
      .from('contact_notes')
      .insert({
        contact_id: contactId,
        account_id: ctx.accountId,
        user_id: ctx.userId,
        note_text: text,
      })
      .select(NOTE_COLUMNS)
      .single();
    if (noteError || !note)
      return NextResponse.json({ error: 'note_not_saved' }, { status: 500 });

    const mentions = {
      notified: [] as string[],
      skipped: [] as string[],
      failed: false,
    };
    if (mentioned.length) {
      const { data, error } = await supabaseAdmin().rpc(
        'record_note_mentions',
        {
          p_account_id: ctx.accountId,
          p_note_id: note.id,
          p_author: ctx.userId,
          p_user_ids: mentioned,
        }
      );
      const result = data as {
        notified?: string[];
        skipped?: string[];
        conversation_id?: string | null;
      } | null;
      if (error || !result) {
        // La nota está guardada: no se devuelve un error que invite a escribirla otra vez.
        log.error('note.mentions_failed', { noteId: note.id, error });
        mentions.failed = true;
      } else {
        mentions.notified = result.notified ?? [];
        mentions.skipped = result.skipped ?? [];
        const conversationId = result.conversation_id ?? undefined;
        if (mentions.notified.length && conversationId) {
          const userIds = mentions.notified;
          after(() =>
            sendAccountPush({
              accountId: ctx.accountId,
              userIds,
              kind: 'mention',
              conversationId,
              noteId: note.id,
            })
          );
        }
      }
    }
    return NextResponse.json({ note, mentions }, { status: 201 });
  }
);
