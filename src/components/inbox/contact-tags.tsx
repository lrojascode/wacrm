'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Plus, Tag as TagIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { tagStyle } from '@/components/contacts/tag-style';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import { addContactTag, deleteContactTag } from '@/lib/contacts/tag-api';
import type { InboxStore } from '@/lib/inbox/store';
import type { Tag } from '@/types';
import { useInboxSlice } from './inbox-data-provider';

interface ContactTagsProps {
  contactId: string;
  /** Those the client has, as last read. */
  tags: Tag[];
  onTagsChange: (change: (tags: Tag[]) => Tag[]) => void;
  /** They could not be read: "no tags" would not be true. */
  failed: boolean;
  /** Null outside the inbox: then they are only shown. */
  store: InboxStore | null;
}

const withTag = (tags: Tag[], tag: Tag, on: boolean) => {
  const others = tags.filter(({ id }) => id !== tag.id);
  return on ? [...others, tag] : others;
};

/** The client's tags beside the chat, and the menu that changes them. */
export function ContactTags({
  contactId,
  tags,
  onTagsChange,
  failed,
  store,
}: ContactTagsProps) {
  const t = useTranslations('Inbox.sidebar');
  const { can } = useWorkspacePermissions();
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
      onTagsChange((prev) => withTag(prev, tag, on));
      // The list shows and filters by them too.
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

  return (
    <div>
      <div className="text-muted-foreground flex items-center gap-2 px-1 text-xs font-medium tracking-wider uppercase">
        <TagIcon className="h-3 w-3" />
        {t('tags')}
        {store && can('contacts.write') && (
          <TagMenu
            store={store}
            has={new Set(shown.map(({ id }) => id))}
            saving={saving}
            onToggle={toggle}
          />
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {shown.length === 0 && !failed ? (
          <p className="text-muted-foreground px-1 text-xs">{t('noTags')}</p>
        ) : (
          shown.map((tag) => (
            <span
              key={tag.id}
              className="max-w-full rounded-full px-2 py-0.5 text-[10px] font-medium wrap-anywhere"
              style={tagStyle(tag.color)}
            >
              {tag.name}
            </span>
          ))
        )}
      </div>
    </div>
  );
}

function TagMenu({
  store,
  has,
  saving,
  onToggle,
}: {
  store: InboxStore;
  has: ReadonlySet<string>;
  saving: ReadonlyMap<string, boolean>;
  onToggle: (tag: Tag, on: boolean) => void;
}) {
  const t = useTranslations('Inbox.sidebar');
  const all = useInboxSlice(store, (state) => state.tags);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="text-primary ml-auto tracking-normal normal-case"
          />
        }
      >
        <Plus />
        {t('editTags')}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-64 w-56">
        {all.length === 0 && (
          <DropdownMenuItem render={<Link href="/settings?tab=fields" />}>
            {t('createTags')}
          </DropdownMenuItem>
        )}
        {all.map((tag) => (
          <DropdownMenuCheckboxItem
            key={tag.id}
            checked={has.has(tag.id)}
            disabled={saving.has(tag.id)}
            onCheckedChange={(on) => onToggle(tag, on)}
          >
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: tag.color }}
            />
            <span className="truncate">{tag.name}</span>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
