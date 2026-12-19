'use client';

import { Fragment } from 'react';
import { splitByMatches } from '@/lib/inbox/message-search';

/** The text, with what was searched for marked. Without a query, as it is. */
export function HighlightedText({
  text,
  query,
}: {
  text: string;
  query?: string;
}) {
  if (!query) return <>{text}</>;
  return (
    <>
      {splitByMatches(text, query).map((part, index) =>
        part.match ? (
          <mark
            key={index}
            className="bg-warning text-warning-foreground rounded-[2px]"
          >
            {part.text}
          </mark>
        ) : (
          <Fragment key={index}>{part.text}</Fragment>
        )
      )}
    </>
  );
}
