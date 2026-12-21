import type { SupabaseClient } from '@supabase/supabase-js';
import type { Conversation } from '@/types';
import { CONVERSATION_SELECT, normalizeConversations } from './conversations';
import { subscribeInboxChannel } from './realtime';

/** El mismo límite que `set_conversation_user_state` (migración 098). */
export const MAX_PINNED = 5;

/** Una fila de `conversation_user_state`, como la envía la base. */
export interface ChatStateRow {
  conversation_id: string;
  pinned_at: string | null;
  marked_unread_at: string | null;
  /** Cuándo lo archivó. Sigue archivado mientras no llegue un mensaje posterior. */
  archived_at: string | null;
  updated_at: string;
}

/** Lo fijado o marcado por esta persona, por id de chat. Sin entrada: nada. */
export type ChatStates = ReadonlyMap<string, ChatStateRow>;
export const NO_CHAT_STATES: ChatStates = new Map();

const empty = (row: ChatStateRow) =>
  !row.pinned_at && !row.marked_unread_at && !row.archived_at;
const same = (a: ChatStateRow | undefined, b: ChatStateRow) =>
  !!a &&
  a.pinned_at === b.pinned_at &&
  a.marked_unread_at === b.marked_unread_at &&
  a.archived_at === b.archived_at &&
  a.updated_at === b.updated_at;

/** Pone la fila tal cual, o quita la entrada si no fija ni marca nada. */
export function withChatState(
  states: ChatStates,
  row: ChatStateRow
): ChatStates {
  const current = states.get(row.conversation_id);
  if (empty(row) ? !current : same(current, row)) return states;
  const next = new Map(states);
  if (empty(row)) next.delete(row.conversation_id);
  else next.set(row.conversation_id, row);
  return next;
}

/** Una fila que llega por Realtime: una más antigua que la conocida no vale. */
export function applyChatStateRow(
  states: ChatStates,
  row: ChatStateRow
): ChatStates {
  const current = states.get(row.conversation_id);
  if (current && Date.parse(current.updated_at) > Date.parse(row.updated_at))
    return states;
  return withChatState(states, row);
}

/** Una lectura completa. Lo que tiene un cambio en camino conserva lo local. */
export function replaceChatStates(
  current: ChatStates,
  rows: ChatStateRow[],
  writing: ReadonlySet<string>
): ChatStates {
  const next = new Map<string, ChatStateRow>();
  for (const row of rows)
    if (!empty(row) && !writing.has(row.conversation_id))
      next.set(row.conversation_id, row);
  for (const id of writing) {
    const local = current.get(id);
    if (local) next.set(id, local);
  }
  if (
    next.size === current.size &&
    [...next].every(([id, row]) => same(current.get(id), row))
  )
    return current;
  return next;
}

export const isPinned = (states: ChatStates, id: string) =>
  !!states.get(id)?.pinned_at;
export const isMarkedUnread = (states: ChatStates, id: string) =>
  !!states.get(id)?.marked_unread_at;
/**
 * Archivado por esta persona y sin mensajes desde entonces. La misma regla
 * que `inbox_page` (migración 107): un mensaje nuevo lo devuelve a la bandeja.
 */
export function isArchived(
  states: ChatStates,
  conversation: Pick<Conversation, 'id' | 'last_message_at'>
): boolean {
  const archivedAt = states.get(conversation.id)?.archived_at;
  if (!archivedAt) return false;
  return (
    !conversation.last_message_at ||
    Date.parse(conversation.last_message_at) <= Date.parse(archivedAt)
  );
}
export const pinnedCount = (states: ChatStates) =>
  [...states.values()].filter((row) => row.pinned_at).length;

/** Los fijados primero, el último fijado arriba; el resto en el orden recibido. */
export function pinnedFirst(
  rows: Conversation[],
  states: ChatStates
): { pinned: Conversation[]; rest: Conversation[] } {
  const pinned = rows
    .filter((row) => isPinned(states, row.id))
    .sort((a, b) => {
      const order =
        Date.parse(states.get(b.id)!.pinned_at!) -
        Date.parse(states.get(a.id)!.pinned_at!);
      return order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
  if (!pinned.length) return { pinned, rest: rows };
  return { pinned, rest: rows.filter((row) => !isPinned(states, row.id)) };
}

/** Null cuando no se pudo leer: no se sabe nada, así que nada cambia. */
export async function readChatStates(
  client: SupabaseClient,
  signal: AbortSignal
): Promise<ChatStateRow[] | null> {
  const { data, error } = await client
    .rpc('inbox_user_state')
    .abortSignal(signal);
  const rows = (data as { rows?: unknown } | null)?.rows;
  return error || !Array.isArray(rows) ? null : (rows as ChatStateRow[]);
}

export async function readPinnedConversations(
  client: SupabaseClient,
  signal: AbortSignal
): Promise<Conversation[]> {
  const { data, error } = await client
    .rpc('inbox_pinned')
    .select(CONVERSATION_SELECT)
    .abortSignal(signal);
  if (error) throw error;
  return normalizeConversations((data ?? []) as never);
}

export type ChatStateChange = {
  pinned?: boolean;
  markedUnread?: boolean;
  archived?: boolean;
};
export type ChatStateResult =
  | { ok: true; row: ChatStateRow }
  | { ok: false; reason: 'pin_limit' | 'failed' };

export async function writeChatState(
  client: SupabaseClient,
  conversationId: string,
  change: ChatStateChange
): Promise<ChatStateResult> {
  const { data, error } = await client.rpc('set_conversation_user_state', {
    p_conversation_id: conversationId,
    p_pinned: change.pinned ?? null,
    p_marked_unread: change.markedUnread ?? null,
    // Solo cuando se archiva o desarchiva: así fijar y marcar llaman igual que antes.
    ...(change.archived === undefined ? {} : { p_archived: change.archived }),
  });
  const answer = data as
    ({ ok?: boolean; reason?: string } & Partial<ChatStateRow>) | null;
  if (error || !answer) return { ok: false, reason: 'failed' };
  if (answer.ok === false)
    return {
      ok: false,
      reason: answer.reason === 'pin_limit' ? 'pin_limit' : 'failed',
    };
  if (!answer.conversation_id || !answer.updated_at)
    return { ok: false, reason: 'failed' };
  return {
    ok: true,
    row: {
      conversation_id: answer.conversation_id,
      pinned_at: answer.pinned_at ?? null,
      marked_unread_at: answer.marked_unread_at ?? null,
      archived_at: answer.archived_at ?? null,
      updated_at: answer.updated_at,
    },
  };
}

/**
 * Los cambios de esta persona hechos en otra pestaña o dispositivo. Canal
 * aparte del de la empresa: si falla, la bandeja sigue. Un borrado no se
 * escucha (solo viaja la clave); por eso las filas nunca se borran al desfijar.
 * `onReady` avisa de que pudo perderse algo: toca leer de nuevo.
 */
export function subscribeChatStates(
  client: SupabaseClient,
  userId: string,
  onRow: (row: ChatStateRow) => void,
  onReady: () => void
): () => void {
  const table = {
    schema: 'public',
    table: 'conversation_user_state',
    filter: `user_id=eq.${userId}`,
  } as const;
  const receive = (payload: { new: unknown }) => {
    const row = payload.new as Partial<ChatStateRow> | null;
    if (row?.conversation_id && row.updated_at)
      onRow({
        conversation_id: row.conversation_id,
        pinned_at: row.pinned_at ?? null,
        marked_unread_at: row.marked_unread_at ?? null,
        archived_at: row.archived_at ?? null,
        updated_at: row.updated_at,
      });
  };
  return subscribeInboxChannel(
    client,
    `chat-state:${userId}`,
    (channel) =>
      channel
        .on('postgres_changes', { event: 'INSERT', ...table }, receive)
        .on('postgres_changes', { event: 'UPDATE', ...table }, receive),
    () => {},
    onReady
  );
}
