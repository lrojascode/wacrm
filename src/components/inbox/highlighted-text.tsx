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
            className="bg-warning text-warning-foreground -mx-0.5 rounded-[3px] box-decoration-clone px-0.5"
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
