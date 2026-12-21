// Lo que se envía al modelo de un chat perdido: solo texto, con marcas para
// los archivos. Servidor.
import type { SupabaseClient } from '@supabase/supabase-js';

export interface LossTranscript {
  /** Lo que se envía al modelo. */
  text: string;
  /** Solo las líneas del cliente, unidas con saltos de línea: para comprobar la cita. */
  customerText: string;
  messages: number;
}

export interface TranscriptMessage {
  sender_type: string;
  content_type: string;
  content_text: string | null;
  template_name: string | null;
  created_at: string | null;
}

export const MAX_TRANSCRIPT_CHARS = 16_000;
export const HEAD_CHARS = 3_000;
export const MAX_MESSAGE_CHARS = 2_000;
export const MAX_MESSAGES = 400;

const WHO: Record<string, string> = {
  customer: 'Customer',
  agent: 'Seller',
  bot: 'Assistant',
};

export function renderLossTranscript(
  messages: readonly TranscriptMessage[]
): LossTranscript {
  const lines: string[] = [];
  const customer: string[] = [];
  for (const m of messages) {
    const stamp = m.created_at
      ? m.created_at.slice(0, 16).replace('T', ' ')
      : 'unknown time';
    const who = WHO[m.sender_type] ?? m.sender_type;
    const kind = m.content_type === 'text' ? '' : ` [${m.content_type}]`;
    let content = '';
    if (m.content_type !== 'call') {
      content = (m.content_text ?? '')
        .trim()
        .replace(/\r?\n|\r/g, ' ')
        .slice(0, MAX_MESSAGE_CHARS);
      if (content === '' && m.template_name) content = m.template_name;
    }
    lines.push(`${stamp} ${who}${kind}: ${content}`);
    if (m.sender_type === 'customer') customer.push(content);
  }

  const total = lines.reduce((sum, line) => sum + line.length + 1, 0);
  let text: string;
  if (total <= MAX_TRANSCRIPT_CHARS) {
    text = lines.join('\n');
  } else {
    const head: string[] = [];
    let used = 0;
    for (const line of lines) {
      if (used + line.length + 1 > HEAD_CHARS) break;
      head.push(line);
      used += line.length + 1;
    }
    const tail: string[] = [];
    used = 0;
    for (let i = lines.length - 1; i >= head.length; i--) {
      if (used + lines[i].length + 1 > MAX_TRANSCRIPT_CHARS - HEAD_CHARS) break;
      tail.unshift(lines[i]);
      used += lines[i].length + 1;
    }
    const omitted = lines.length - head.length - tail.length;
    text = [...head, `[... ${omitted} messages omitted ...]`, ...tail].join(
      '\n'
    );
  }

  return { text, customerText: customer.join('\n'), messages: messages.length };
}

/** `null`: el chat no es de la empresa o el cliente no escribió nada en la ventana. */
export async function loadLossTranscript(
  db: SupabaseClient,
  accountId: string,
  item: { conversation_id: string; window_start: string; window_end: string }
): Promise<LossTranscript | null> {
  // `messages` no tiene `account_id`: esta es la comprobación de empresa de la
  // lectura siguiente.
  const chat = await db
    .from('conversations')
    .select('id')
    .eq('id', item.conversation_id)
    .eq('account_id', accountId)
    .maybeSingle();
  if (chat.error) throw chat.error;
  if (!chat.data) return null;

  const { data, error } = await db
    .from('messages')
    .select(
      'sender_type, content_type, content_text, template_name, created_at'
    )
    .eq('conversation_id', item.conversation_id)
    .gte('created_at', item.window_start)
    .lte('created_at', item.window_end)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(MAX_MESSAGES);
  if (error) throw error;

  const rows = ((data ?? []) as TranscriptMessage[]).slice().reverse();
  if (!rows.some((row) => row.sender_type === 'customer')) return null;
  return renderLossTranscript(rows);
}
