'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { addContactTag, deleteContactTag } from '@/lib/contacts/tag-api';
import type { InboxStore } from '@/lib/inbox/store';
import type { Tag } from '@/types';

const withTag = (tags: Tag[], tag: Tag, on: boolean) => {
  const others = tags.filter(({ id }) => id !== tag.id);
  return on ? [...others, tag] : others;
};

interface ContactTagsOptions {
  contactId: string;
  /** Those the client has, as last read. */
  tags: Tag[];
  store: InboxStore | null;
  /** Once saved. Whoever reads them from the inbox needs nothing here. */
  onSaved?: (change: (tags: Tag[]) => Tag[]) => void;
}

/** The client's tags, by name, and how to change them from the inbox. */
export function useContactTags({
  contactId,
  tags,
  store,
  onSaved,
}: ContactTagsOptions) {
  const t = useTranslations('Inbox.sidebar');
  /** Being saved: shown as they will be, whatever is read meanwhile. */
  const [saving, setSaving] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [unsaved, setUnsaved] = useState<Tag[]>([]);

  const shown = [
    ...tags.filter((tag) => saving.get(tag.id) !== false),
    ...unsaved.filter(
      (tag) => saving.get(tag.id) && !tags.some(({ id }) => id === tag.id)
    ),
  ].sort((a, b) => a.name.localeCompare(b.name));

  async function toggle(tag: Tag, on: boolean) {
    if (saving.has(tag.id)) return;
    setSaving((prev) => new Map(prev).set(tag.id, on));
    if (on) setUnsaved((prev) => withTag(prev, tag, true));
    try {
      await (on ? addContactTag : deleteContactTag)(contactId, tag.id);
      onSaved?.((prev) => withTag(prev, tag, on));
      // The list and the chat show them too.
      for (const row of store?.getState().conversations ?? [])
        if (row.contact_id === contactId)
          store?.patchConversation(row.id, (current) =>
            current.contact
              ? {
                  ...current,
                  contact: {
                    ...current.contact,
                    tags: withTag(current.contact.tags ?? [], tag, on),
                  },
                }
              : current
          );
    } catch (error) {
      console.error('Failed to change the contact tags:', error);
      toast.error(t('tagError'));
    } finally {
      setSaving((prev) => {
        const next = new Map(prev);
        next.delete(tag.id);
        return next;
      });
    }
  }

  return { shown, saving, toggle };
}
