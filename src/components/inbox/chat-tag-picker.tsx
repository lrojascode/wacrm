'use client';

import { ChevronDown, Tag as TagIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  DropdownMenu,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { InboxStore } from '@/lib/inbox/store';
import type { Contact } from '@/types';
import { TagMenuContent } from './tag-menu-content';
import { useContactTags } from './use-contact-tags';

const DOTS = 3;

/** The client's tags in the header of the chat: a tap changes them. */
export function ChatTagPicker({
  contact,
  store,
}: {
  contact: Contact;
  store: InboxStore;
}) {
  const t = useTranslations('Inbox.sidebar');
  const { shown, saving, toggle } = useContactTags({
    contactId: contact.id,
    tags: contact.tags ?? [],
    store,
  });
  const names = shown.map(({ name }) => name).join(', ');
  const label =
    shown.length === 0
      ? t('addTags')
      : shown.length === 1
        ? shown[0].name
        : t('tagCount', { count: shown.length });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={shown.length > 1 ? `${label}: ${names}` : label}
        title={names || label}
        className="border-border text-foreground hover:bg-muted inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-medium pointer-coarse:min-h-11"
      >
        {shown.length === 0 ? (
          <TagIcon aria-hidden className="text-muted-foreground size-3.5" />
        ) : (
          <span aria-hidden className="flex -space-x-1">
            {shown.slice(0, DOTS).map((tag) => (
              <span
                key={tag.id}
                data-dot
                className="ring-background lg:ring-card size-2.5 rounded-full ring-1"
                style={{ backgroundColor: tag.color }}
              />
            ))}
          </span>
        )}
        {/* Beside the contact panel, or on a phone, there is only room for
            the colours. */}
        <span className="hidden max-w-32 truncate @2xl:inline">{label}</span>
        <ChevronDown aria-hidden className="size-3" />
      </DropdownMenuTrigger>
      <TagMenuContent
        store={store}
        shown={shown}
        saving={saving}
        onToggle={toggle}
      />
    </DropdownMenu>
  );
}
