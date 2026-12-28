// ============================================================
// The contents of one downloadable part of the files customers send
// (migration 114): each file as `month/contact/date time id.ext`, and
// `indice.csv` last, so that it only lists what went in.
//
// Server only: it uses the service client, so every query filters by account.
// ============================================================

import { toCsv } from '@/lib/export/csv';
import { pages } from '@/lib/export/paginate';
import { toWallTimeInput } from '@/lib/i18n/time-zone';
import { log } from '@/lib/observability/log';
import { inboundPath } from '@/lib/storage/inbound-media';
import { accountTimeZone } from '@/lib/storage/inbound-media-state';
import type { MediaStore } from '@/lib/storage/media-store';
import { supabaseAdmin } from '@/lib/supabase/admin';

/** How many rows of details are read at a time. */
const BATCH = 100;

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/3gpp': '3gp',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/amr': 'amr',
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation':
    'pptx',
  'application/msword': 'doc',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.ms-powerpoint': 'ppt',
  'text/plain': 'txt',
};

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** Safe name for a folder or file on Windows, macOS and Linux. */
export function safeName(text: string, fallback: string): string {
  const clean = text.replace(/[\p{Cc}<>:"/\\|?*]/gu, '').trim();
  const name = Array.from(clean)
    .slice(0, 60)
    .join('')
    .replace(/[. ]+$/, '');
  return !name || RESERVED.test(name) ? fallback : name;
}

interface Detail {
  message_id: string;
  content_type: string;
  bytes: number;
  messages: {
    created_at: string;
    content_type: string;
    content_text: string | null;
    conversation_id: string;
    conversations: {
      contacts: { name: string | null; phone: string | null } | null;
    };
  };
}

/** Files of one part, oldest first, and an index of what really went in. */
export async function* mediaParts(
  accountId: string,
  exportId: string,
  store: MediaStore,
  signal: AbortSignal
): AsyncGenerator<{
  name: string;
  input: Response | string;
  lastModified?: Date;
}> {
  const db = supabaseAdmin();
  const zone = await accountTimeZone(accountId);

  // The order is fixed first: rows that expire on the way do not shift it.
  const queue: { id: string; at: string }[] = [];
  type Queued = { message_id: string; messages: { created_at: string } };
  for await (const page of pages<Queued>(
    (first, last) =>
      db
        .from('inbound_media')
        .select('message_id, messages!inner(created_at)')
        .eq('account_id', accountId)
        .eq('export_id', exportId)
        .eq('status', 'stored')
        .order('message_id')
        .range(first, last) as unknown as PromiseLike<{
        data: Queued[] | null;
        error: unknown;
      }>
  )) {
    for (const row of page) {
      queue.push({ id: row.message_id, at: row.messages.created_at });
    }
  }
  queue.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));

  const index = [
    [
      'archivo',
      'fecha',
      'contacto',
      'telefono',
      'id_chat',
      'id_mensaje',
      'tipo',
      'bytes',
      'texto',
    ],
  ];
  for (let start = 0; start < queue.length; start += BATCH) {
    const ids = queue.slice(start, start + BATCH).map((row) => row.id);
    const { data, error } = await db
      .from('inbound_media')
      .select(
        'message_id, content_type, bytes, messages!inner(created_at, content_type, content_text, conversation_id, conversations!inner(contacts(name, phone)))'
      )
      .eq('account_id', accountId)
      .eq('export_id', exportId)
      .eq('status', 'stored')
      .in('message_id', ids);
    if (error) throw error;
    const details = new Map(
      (data as unknown as Detail[]).map((row) => [row.message_id, row])
    );

    for (const messageId of ids) {
      const row = details.get(messageId);
      if (!row) continue;
      signal.throwIfAborted();
      const object = await store.get(
        inboundPath(accountId, messageId),
        null,
        signal
      );
      if (!object) {
        const expired = await db
          .from('inbound_media')
          .update({ status: 'expired', bytes: null, export_id: null })
          .eq('account_id', accountId)
          .eq('message_id', messageId)
          .eq('status', 'stored');
        if (expired.error) throw expired.error;
        log.warn('media.object_missing', { accountId, messageId });
        continue;
      }

      const message = row.messages;
      const contact = message.conversations.contacts;
      const phone = contact?.phone ?? '';
      // What the clock of the company said. Read back without a zone, so the
      // date inside the ZIP shows that same hour.
      const wall = toWallTimeInput(new Date(message.created_at), zone);
      const type = row.content_type.split(';')[0].trim().toLowerCase();
      const folder = safeName(contact?.name ?? '', safeName(phone, 'contacto'));
      const file = `${wall.slice(0, 10)} ${wall.slice(11).replace(':', '')} ${messageId.slice(0, 8)}.${EXTENSIONS[type] ?? 'bin'}`;
      const name = `${wall.slice(0, 7)}/${folder}/${file}`;

      yield { name, input: object, lastModified: new Date(wall) };
      index.push([
        name,
        wall.replace('T', ' '),
        contact?.name ?? '',
        phone,
        message.conversation_id,
        messageId,
        message.content_type,
        String(row.bytes),
        message.content_text ?? '',
      ]);
    }
  }
  // The BOM makes Excel read it as UTF-8.
  yield { name: 'indice.csv', input: `\uFEFF${toCsv(index)}` };
}
