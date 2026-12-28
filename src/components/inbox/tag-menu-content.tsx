'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import type { InboxStore } from '@/lib/inbox/store';
import type { Tag } from '@/types';
import { useInboxSlice } from './inbox-data-provider';

interface TagMenuContentProps {
  store: InboxStore;
  /** Those the client has. */
  shown: readonly Tag[];
  saving: ReadonlyMap<string, boolean>;
  onToggle: (tag: Tag, on: boolean) => void;
}

/** Every tag of the account, with the client's own ticked. */
export function TagMenuContent({
  store,
  shown,
  saving,
  onToggle,
}: TagMenuContentProps) {
  const t = useTranslations('Inbox.sidebar');
  const all = useInboxSlice(store, (state) => state.tags);
  return (
    <DropdownMenuContent align="end" className="max-h-64 w-56">
      {all.length === 0 && (
        <DropdownMenuItem render={<Link href="/settings?tab=fields" />}>
          {t('createTags')}
        </DropdownMenuItem>
      )}
      {all.map((tag) => (
        <DropdownMenuCheckboxItem
          key={tag.id}
          checked={shown.some(({ id }) => id === tag.id)}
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
  );
}
