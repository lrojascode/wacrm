'use client';

import { ImageOff } from 'lucide-react';
import { useTranslations } from 'next-intl';

import type { MediaState } from '@/lib/media/media-state';

/** In place of a file that can no longer be opened. */
export function MediaGone({ state }: { state: MediaState }) {
  const t = useTranslations('Inbox.bubble');
  return (
    <div className="bg-muted/40 text-muted-foreground flex max-w-60 items-center gap-2 rounded-lg px-3 py-2 text-xs">
      <ImageOff aria-hidden className="size-4 shrink-0" />
      <span className="min-w-0 wrap-anywhere">
        {t(state === 'released' ? 'mediaReleased' : 'mediaNotSaved')}
      </span>
    </div>
  );
}
