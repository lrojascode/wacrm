const DEAL_CHANGED_EVENT = 'wacrm:deal-changed';

export function announceDealChange(contactId: string | null) {
  window.dispatchEvent(
    new CustomEvent(DEAL_CHANGED_EVENT, { detail: { contactId } })
  );
}
