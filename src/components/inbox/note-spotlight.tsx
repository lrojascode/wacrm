'use client';

import { useEffect, useRef, useState } from 'react';
import { StickyNote, X } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useAuth } from '@/hooks/use-auth';
import { createClient } from '@/lib/supabase/client';
import type { ContactNote } from '@/types';
import { NoteText } from './note-text';

interface NoteSpotlightProps {
  noteId: string;
  /** El contacto del chat abierto. Null mientras no se conoce. */
  contactId: string | null;
  names?: ReadonlyMap<string, string>;
  onClose: () => void;
}

export function NoteSpotlight({
  noteId,
  contactId,
  names,
  onClose,
}: NoteSpotlightProps) {
  const t = useTranslations('Inbox.mentions');
  const format = useFormatter();
  const { user } = useAuth();
  const card = useRef<HTMLElement>(null);
  // undefined: leyendo. null: no existe o no se puede leer.
  const [state, setState] = useState<{
    id: string;
    note: ContactNote | null | undefined;
  }>({ id: noteId, note: undefined });
  const note = state.id === noteId ? state.note : undefined;

  useEffect(() => {
    let cancelled = false;
    void createClient()
      .from('contact_notes')
      .select('id, contact_id, user_id, note_text, created_at')
      .eq('id', noteId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!cancelled)
          setState({
            id: noteId,
            note: error ? null : ((data as ContactNote | null) ?? null),
          });
      });
    return () => {
      cancelled = true;
    };
  }, [noteId]);

  // Quien llega con el teclado o un lector de pantalla empieza en la nota.
  useEffect(() => {
    card.current?.focus();
  }, [noteId]);

  // De otro contacto: el enlace no corresponde a este chat.
  const shown =
    note && (!contactId || note.contact_id === contactId) ? note : null;
  const author = shown?.user_id ? names?.get(shown.user_id)?.trim() : undefined;

  return (
    <aside
      ref={card}
      tabIndex={-1}
      role="region"
      aria-label={t('spotlightTitle')}
      data-testid="note-spotlight"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
      className="border-warning/50 bg-background absolute inset-x-3 top-16 z-20 rounded-xl border p-3 shadow-lg outline-none lg:right-4 lg:left-auto lg:w-96"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <StickyNote aria-hidden className="size-3.5" />
          {t('spotlightTitle')}
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('spotlightClose')}
          className="text-muted-foreground hover:bg-muted -mt-1 -mr-1 grid size-8 shrink-0 place-items-center rounded-md pointer-coarse:size-11"
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>
      {note === undefined ? (
        <p role="status" className="text-muted-foreground mt-2 text-sm">
          {t('spotlightLoading')}
        </p>
      ) : !shown ? (
        <p role="status" className="text-muted-foreground mt-2 text-sm">
          {t('spotlightGone')}
        </p>
      ) : (
        <>
          <p className="mt-2 max-h-[40dvh] overflow-y-auto text-sm break-words whitespace-pre-wrap">
            <NoteText text={shown.note_text} names={names} meId={user?.id} />
          </p>
          <p className="text-muted-foreground mt-2 text-[11px]">
            {t('spotlightBy', {
              author: author || t('spotlightUnknownAuthor'),
            })}
            {' · '}
            {format.dateTime(new Date(shown.created_at), {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
          </p>
        </>
      )}
    </aside>
  );
}
