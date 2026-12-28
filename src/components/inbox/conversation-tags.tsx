'use client';

import { useTranslations } from 'next-intl';
import { tagStyle } from '@/components/contacts/tag-style';
import type { Tag } from '@/types';

const VISIBLE = 2;
const CHIP = 'rounded px-1.5 py-0.5 text-[10px] leading-tight font-medium';

/** The client's tags in a row of the list: the first ones, and how many are left. */
export function ConversationTags({ tags }: { tags: readonly Tag[] }) {
  const t = useTranslations('Inbox.conversationList');
  if (!tags.length) return null;
  // The database gives them in no fixed order.
  const sorted = tags.toSorted((a, b) => a.name.localeCompare(b.name));
  const rest = sorted.slice(VISIBLE);
  const others = rest.length
    ? t('moreTags', {
        count: rest.length,
        names: rest.map((tag) => tag.name).join(', '),
      })
    : undefined;
  return (
    <>
      {sorted.slice(0, VISIBLE).map((tag) => (
        <span
          key={tag.id}
          data-tag
          title={tag.name}
          className={`${CHIP} min-w-0 truncate`}
          style={tagStyle(tag.color)}
        >
          {tag.name}
        </span>
      ))}
      {others && (
        <span
          role="img"
          aria-label={others}
          title={others}
          className={`${CHIP} bg-muted text-muted-foreground shrink-0`}
        >
          +{rest.length}
        </span>
      )}
    </>
  );
}
