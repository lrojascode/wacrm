import type { Conversation } from '@/types';
import { matchesContactFilters } from './conversations';
import type { InboxQueue, InboxView } from './store';
import { isArchived, type ChatStates } from './user-state';

/** Who is looking: some queues depend on it. */
export interface Viewer {
  userId?: string;
  hasAi: boolean;
  /** Lo que esta persona marcó como no leído cuenta en el filtro «sin leer». */
  chatStates?: ChatStates;
}

export function inQueue(
  row: Conversation,
  queue: InboxQueue,
  { userId, hasAi }: Viewer
): boolean {
  switch (queue) {
    case 'all':
      return true;
    case 'mine':
      return row.assigned_agent_id === userId;
    case 'unassigned':
      return !row.assigned_agent_id;
    case 'ai':
      return (
        hasAi &&
        !row.assigned_agent_id &&
        !row.ai_autoreply_disabled &&
        row.status === 'open'
      );
    case 'team':
      return Boolean(row.assigned_agent_id && row.assigned_agent_id !== userId);
  }
}

/**
 * Whether a chat belongs in the list as it is filtered. `inbox_page`
 * (migrations 084 and 107) asks the server the same: one that only one of the two lets
 * through would be loaded and never shown.
 */
export function matchesView(
  row: Conversation,
  view: InboxView,
  viewer: Viewer
): boolean {
  // Lo archivado solo sale en «Archivados», o al buscar en «Todas»
  // (`inbox_page`, migración 107).
  const archived = !!viewer.chatStates && isArchived(viewer.chatStates, row);
  const text = view.search.trim().toLowerCase();
  if (view.filter === 'archived') {
    if (!archived) return false;
  } else if (archived && !showsArchived(view)) {
    return false;
  } else if (view.filter === 'unread') {
    if (
      !(row.unread_count > 0) &&
      !viewer.chatStates?.get(row.id)?.marked_unread_at
    )
      return false;
  } else if (view.filter === 'snoozed') {
    if (row.status !== 'pending' || !row.snoozed_until) return false;
  } else if (view.filter !== 'all' && row.status !== view.filter) return false;

  if (
    !matchesContactFilters(row, {
      tagIds: view.selectedTagIds,
      company: view.selectedCompany,
    })
  )
    return false;

  if (
    text &&
    ![row.contact?.name, row.contact?.phone, row.last_message_text].some(
      (value) => value?.toLowerCase().includes(text)
    )
  )
    return false;

  return (
    inQueue(row, view.queue, viewer) &&
    (!view.unreplied || row.last_inbox_sender === 'customer')
  );
}

/** Si estos filtros enseñan archivados: «Archivados», o buscar en «Todas». */
export const showsArchived = (view: InboxView): boolean =>
  view.filter === 'archived' || (view.filter === 'all' && !!view.search.trim());

/** Same key, same rows from the server in the same order. */
export const viewKey = (view: InboxView): string =>
  JSON.stringify([
    view.filter,
    view.queue,
    view.search.trim().toLowerCase(),
    [...view.selectedTagIds].sort(),
    view.selectedCompany,
    view.unreplied,
    view.oldestFirst,
  ]);

/** Every chat, newest first. */
export const EVERYTHING = viewKey({
  filter: 'all',
  queue: 'all',
  search: '',
  selectedTagIds: [],
  selectedCompany: null,
  unreplied: false,
  oldestFirst: false,
});
