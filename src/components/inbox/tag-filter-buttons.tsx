'use client';

import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { Tag } from '@/types';

/** How many a computer keeps over the list, besides the chosen ones. */
const TAG_BUTTONS = 3;
const PILL =
  'inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium lg:min-h-6 lg:px-2 lg:text-[11px] pointer-coarse:min-h-11';
const pillColor = (pressed: boolean) =>
  pressed
    ? 'border-primary bg-primary-soft text-primary'
    : 'text-muted-foreground hover:bg-muted hover:text-foreground';

interface TagFilterButtonsProps {
  /** Most used first. */
  tags: readonly Tag[];
  selected: readonly string[];
  onToggle: (id: string) => void;
  onClear: () => void;
}

/** Everyone, the most used tags, and a menu with the rest. */
export function TagFilterButtons({
  tags,
  selected,
  onToggle,
  onClear,
}: TagFilterButtonsProps) {
  const t = useTranslations('Inbox.conversationList');
  if (!tags.length) return null;
  const dot = (tag: Tag) => (
    <span
      aria-hidden
      className="size-2 shrink-0 rounded-full"
      style={{ backgroundColor: tag.color }}
    />
  );
  return (
    <div
      role="group"
      aria-label={t('filterByTag')}
      className="flex min-w-0 items-center gap-1.5 overflow-x-auto lg:flex-wrap lg:gap-1"
    >
      <button
        type="button"
        aria-pressed={selected.length === 0}
        onClick={onClear}
        className={cn(PILL, pillColor(selected.length === 0))}
      >
        {t('everyTag')}
      </button>
      {tags.map((tag, index) => {
        const pressed = selected.includes(tag.id);
        return (
          <button
            key={tag.id}
            type="button"
            aria-pressed={pressed}
            title={tag.name}
            onClick={() => onToggle(tag.id)}
            className={cn(
              PILL,
              pillColor(pressed),
              // A phone has no menu: there they are all here.
              index >= TAG_BUTTONS && !pressed && 'lg:hidden'
            )}
          >
            {dot(tag)}
            <span className="max-w-32 truncate">{tag.name}</span>
          </button>
        );
      })}
      {tags.length > TAG_BUTTONS && (
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={t('allTags')}
            title={t('allTags')}
            className={cn(PILL, pillColor(false), 'max-lg:hidden')}
          >
            <ChevronDown aria-hidden className="size-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="border-border bg-popover max-h-64 w-56"
          >
            {tags.map((tag) => (
              <DropdownMenuCheckboxItem
                key={tag.id}
                checked={selected.includes(tag.id)}
                onCheckedChange={() => onToggle(tag.id)}
              >
                {dot(tag)}
                <span className="truncate">{tag.name}</span>
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
