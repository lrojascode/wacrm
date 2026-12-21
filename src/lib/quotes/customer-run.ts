import type { Message } from '@/types';

export type RunMessage = Pick<
  Message,
  'id' | 'created_at' | 'sender_type' | 'content_type' | 'content_text'
>;

export const RUN_MAX_MESSAGES = 5;
export const RUN_MAX_SPAN_MS = 24 * 60 * 60 * 1000;

function counts(m: RunMessage): boolean {
  return (
    m.sender_type === 'customer' &&
    m.content_type !== 'call' &&
    Boolean(m.content_text?.trim())
  );
}

/** Mensajes seguidos del cliente, con texto, sin una respuesta de una persona del equipo entre ellos. */
export function customerRun<T extends RunMessage>(
  messages: T[],
  anchorId?: string
): T[] {
  const sorted = [...messages].sort((a, b) => {
    const diff = Date.parse(a.created_at) - Date.parse(b.created_at);
    if (diff !== 0) return diff;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  let anchor = -1;
  if (anchorId === undefined) {
    for (let i = sorted.length - 1; i >= 0; i--) {
      if (counts(sorted[i])) {
        anchor = i;
        break;
      }
    }
  } else {
    anchor = sorted.findIndex((m) => m.id === anchorId);
  }
  if (anchor < 0 || !counts(sorted[anchor])) return [];

  let start = anchor;
  while (start > 0 && sorted[start - 1].sender_type !== 'agent') start--;
  let end = anchor;
  while (end < sorted.length - 1 && sorted[end + 1].sender_type !== 'agent')
    end++;

  let block = sorted.slice(start, end + 1).filter(counts);
  if (block.length === 0) return [];

  const newest = Date.parse(block[block.length - 1].created_at);
  block = block.filter(
    (m) => newest - Date.parse(m.created_at) <= RUN_MAX_SPAN_MS
  );

  if (block.length > RUN_MAX_MESSAGES) {
    const tail = block.slice(-RUN_MAX_MESSAGES);
    if (tail.some((m) => m.id === sorted[anchor].id)) return tail;
    const at = block.findIndex((m) => m.id === sorted[anchor].id);
    // Si el 24 h dejó fuera al ancla, se queda la cola.
    return at < 0 ? tail : block.slice(at, at + RUN_MAX_MESSAGES);
  }
  return block;
}
