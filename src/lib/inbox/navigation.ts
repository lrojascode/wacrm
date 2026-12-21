// Moving between chats changes the URL without asking the server: the screen
// and its data are already here, and it has to work with no connection. The
// router follows `pushState` and `replaceState`, and `usePathname` with them.

interface EntryState {
  /** Opened from the list, which is the entry before this one. */
  wacrmFromList?: boolean;
}

/** `/inbox` → null, `/inbox/<id>` → the id. Anything deeper is ignored. */
export function chatIdFromPath(pathname: string | null): string | null {
  const id = /^\/inbox\/([^/?#]+)/.exec(pathname ?? '')?.[1];
  return id ? decodeURIComponent(id) : null;
}

export function openChat(id: string, fromList: boolean) {
  const state: EntryState = fromList ? { wacrmFromList: true } : {};
  window.history.pushState(state, '', `/inbox/${id}`);
}

/**
 * Back to the list, never to whatever is behind the inbox. It goes back when
 * the list is what is behind, so that Back does not open the chat again.
 */
export function closeChat() {
  if ((window.history.state as EntryState | null)?.wacrmFromList)
    window.history.back();
  else leaveChat();
}

/** The chat is gone: it must not stay in the history either. */
export function leaveChat() {
  window.history.replaceState(null, '', '/inbox');
}

const NOTE_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
/** Something changed `?note=` without a navigation. */
export const NOTE_LINK_EVENT = 'wacrm:note-link';

export const noteLink = (conversationId: string, noteId: string) =>
  `/inbox/${conversationId}?note=${noteId}`;

/** The note the address points to, or null. Only reads. */
export function noteFromLocation(): string | null {
  const id = new URLSearchParams(window.location.search).get('note');
  return id && NOTE_ID.test(id) ? id.toLowerCase() : null;
}

/** Takes `?note=` out of the address: a reload must not open the note again. */
export function clearNoteFromLocation() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('note')) return;
  url.searchParams.delete('note');
  window.history.replaceState(
    window.history.state,
    '',
    url.pathname + url.search + url.hash
  );
  window.dispatchEvent(new Event(NOTE_LINK_EVENT));
}

/** From inside the inbox: go to a note without asking the server. */
export function openNote(conversationId: string, noteId: string) {
  window.history.pushState({}, '', noteLink(conversationId, noteId));
  window.dispatchEvent(new Event(NOTE_LINK_EVENT));
}

export function subscribeNoteLink(listener: () => void) {
  window.addEventListener(NOTE_LINK_EVENT, listener);
  window.addEventListener('popstate', listener);
  return () => {
    window.removeEventListener(NOTE_LINK_EVENT, listener);
    window.removeEventListener('popstate', listener);
  };
}
