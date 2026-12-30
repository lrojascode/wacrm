'use client';

import { Fragment } from 'react';
import { markParts } from '@/lib/inbox/links';

/** Un texto con sus enlaces pulsables y, si se busca algo, lo encontrado marcado. */
export function MessageText({
  text,
  query,
  inThread = false,
}: {
  text: string;
  query?: string;
  /** En el hilo se llega con las flechas: Tab solo para en los mensajes. */
  inThread?: boolean;
}) {
  return (
    <>
      {markParts(text, query).map((part, index) => {
        const content = part.pieces.map((piece, at) =>
          piece.match ? (
            <mark
              key={at}
              className="bg-warning text-warning-foreground -mx-0.5 rounded-[3px] box-decoration-clone px-0.5"
            >
              {piece.text}
            </mark>
          ) : (
            <Fragment key={at}>{piece.text}</Fragment>
          )
        );
        if (!part.href) return <Fragment key={index}>{content}</Fragment>;
        return (
          <a
            key={index}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            data-message-link
            draggable={false}
            tabIndex={inThread ? -1 : undefined}
            className="rounded-[2px] wrap-anywhere underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-current"
          >
            {content}
          </a>
        );
      })}
    </>
  );
}
