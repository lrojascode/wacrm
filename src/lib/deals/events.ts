const DEAL_CHANGED_EVENT = 'wacrm:deal-changed';

/** `contactId` nulo: no se sabe de quién; quien escucha recarga lo suyo. */
export function announceDealChange(contactId: string | null) {
  window.dispatchEvent(
    new CustomEvent(DEAL_CHANGED_EVENT, { detail: { contactId } })
  );
}

export function subscribeDealChanges(
  listener: (contactId: string | null) => void
): () => void {
  const handle = (event: Event) =>
    listener(
      (event as CustomEvent<{ contactId?: string | null }>).detail?.contactId ??
        null
    );
  window.addEventListener(DEAL_CHANGED_EVENT, handle);
  return () => window.removeEventListener(DEAL_CHANGED_EVENT, handle);
}
