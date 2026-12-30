'use client';

import { Plus, Tag as TagIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { tagStyle } from '@/components/contacts/tag-style';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import type { InboxStore } from '@/lib/inbox/store';
import type { Tag } from '@/types';
import { TagMenuContent } from './tag-menu-content';
import { useContactTags } from './use-contact-tags';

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
  const { shown, saving, toggle } = useContactTags({
    contactId,
    tags,
    store,
    onSaved: onTagsChange,
  });

  return (
    <div>
      <div className="text-muted-foreground flex items-center gap-2 px-1 text-xs font-medium tracking-wider uppercase">
        <TagIcon className="h-3 w-3" />
        {t('tags')}
        {store && can('contacts.write') && (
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
            <TagMenuContent
              store={store}
              shown={shown}
              saving={saving}
              onToggle={toggle}
            />
          </DropdownMenu>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {shown.length === 0 && !failed ? (
          <p className="text-muted-foreground px-1 text-xs">{t('noTags')}</p>
        ) : (
          shown.map((tag) => (
            <span
              key={tag.id}
              className="max-w-full rounded-full px-2 py-0.5 text-[11px] font-medium wrap-anywhere"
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
