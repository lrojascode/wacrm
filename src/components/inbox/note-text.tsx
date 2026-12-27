'use client';

import { parseNote } from '@/lib/notes/mentions';
import { cn } from '@/lib/utils';
import { MessageText } from './message-text';

interface NoteTextProps {
  text: string;
  /** Nombre actual de cada persona, por id. Sin él se usa el de la ficha. */
  names?: ReadonlyMap<string, string>;
  /** Quien mira: su propia mención se resalta más. */
  meId?: string;
}

export function NoteText({ text, names, meId }: NoteTextProps) {
  return (
    <>
      {parseNote(text).map((part, index) =>
        part.type === 'text' ? (
          <MessageText key={index} text={part.text} />
        ) : (
          <span
            key={index}
            data-mention={part.userId}
            className={cn(
              'text-primary rounded px-0.5 font-medium',
              part.userId === meId ? 'bg-primary/25' : 'bg-primary/10'
            )}
          >
            @{names?.get(part.userId)?.trim() || part.label}
          </span>
        )
      )}
    </>
  );
}
