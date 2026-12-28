'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import type { Tag } from '@/types';

/** How many fit over the list on a computer, where the menu has them all. */
export const TAG_BUTTONS = 4;

interface TagFilterButtonsProps {
  /** Most used first. */
  tags: readonly Tag[];
  selected: readonly string[];
  onToggle: (id: string) => void;
}

export function TagFilterButtons({
  tags,
  selected,
  onToggle,
}: TagFilterButtonsProps) {
  const t = useTranslations('Inbox.conversationList');
  if (!tags.length) return null;
  return (
    <div
      role="group"
      aria-label={t('filterByTag')}
      className="flex min-w-0 items-center gap-1.5 overflow-x-auto lg:flex-wrap lg:gap-1"
    >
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
              'inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium lg:min-h-6 lg:px-2 lg:text-[11px] pointer-coarse:min-h-11',
              pressed
                ? 'border-primary bg-primary-soft text-primary'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              // A phone has no menu of tags: there they are all here.
              index >= TAG_BUTTONS && 'lg:hidden'
            )}
          >
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: tag.color }}
            />
            <span className="max-w-32 truncate">{tag.name}</span>
          </button>
        );
      })}
    </div>
  );
}
