'use client';

import type { ReactNode, RefObject } from 'react';
import { Search, ChevronUp, ChevronDown, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/input';
import type { ThreadSearchStatus } from '@/hooks/use-thread-search';
import {
  SEARCH_MAX,
  type MessageSearchErrorCode,
} from '@/lib/inbox/message-search';

interface ThreadSearchBarProps {
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  onQueryChange: (value: string) => void;
  status: ThreadSearchStatus;
  errorCode: MessageSearchErrorCode | null;
  /** Coincidencias cargadas. */
  total: number;
  /** Índice de la actual, desde 0 (0 = la más reciente). */
  current: number;
  capped: boolean;
  /** Se está cargando el tramo de la coincidencia actual. */
  jumping: boolean;
  onOlder: () => void;
  onNewer: () => void;
  onRetry: () => void;
  onClose: () => void;
}

const buttonClass =
  'text-muted-foreground hover:bg-muted grid size-9 shrink-0 place-items-center rounded-md disabled:opacity-40 pointer-coarse:size-11';

export function ThreadSearchBar({
  inputRef,
  query,
  onQueryChange,
  status,
  errorCode,
  total,
  current,
  capped,
  jumping,
  onOlder,
  onNewer,
  onRetry,
  onClose,
}: ThreadSearchBarProps) {
  const t = useTranslations('Inbox.search');
  const canOlder = status === 'ready' && !jumping && current < total - 1;
  const canNewer = status === 'ready' && !jumping && current > 0;
  let label: ReactNode;
  if (jumping) label = t('loadingMatch');
  else if (status === 'short') label = t('tooShortChat');
  else if (status === 'loading') label = t('searching');
  else if (status === 'error') {
    if (errorCode === 'rate_limited') label = t('rateLimited');
    else if (errorCode === 'timeout') label = t('timeout');
    else
      label = (
        <button
          type="button"
          onClick={onRetry}
          className="text-primary hover:underline"
        >
          {t('error')}
        </button>
      );
  } else if (status === 'ready') {
    label =
      total === 0
        ? t('noResults')
        : t(capped ? 'positionCapped' : 'position', {
            current: current + 1,
            total,
          });
  }

  return (
    <div
      role="search"
      data-testid="thread-search"
      className="border-border bg-background lg:bg-card flex shrink-0 items-center gap-1 border-b px-2 py-1.5 lg:px-4"
    >
      <Search aria-hidden className="text-muted-foreground size-4 shrink-0" />
      <Input
        ref={inputRef}
        type="text"
        enterKeyHint="search"
        autoComplete="off"
        value={query}
        maxLength={SEARCH_MAX}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          } else if (event.key === 'Enter') {
            event.preventDefault();
            if (event.shiftKey ? canNewer : canOlder)
              (event.shiftKey ? onNewer : onOlder)();
          }
        }}
        placeholder={t('placeholderInChat')}
        aria-label={t('placeholderInChat')}
        // 16 px con teclado táctil: el iPhone amplía la página con menos.
        className="bg-muted h-9 min-w-0 flex-1 text-base lg:pointer-fine:text-sm"
      />
      <span
        role="status"
        aria-live="polite"
        title={capped ? t('cappedHint', { count: total }) : undefined}
        className="text-muted-foreground shrink-0 px-1 text-xs whitespace-nowrap"
      >
        {label}
      </span>
      <button
        type="button"
        onClick={onOlder}
        disabled={!canOlder}
        aria-label={t('older')}
        title={t('older')}
        className={buttonClass}
      >
        <ChevronUp className="size-4" />
      </button>
      <button
        type="button"
        onClick={onNewer}
        disabled={!canNewer}
        aria-label={t('newer')}
        title={t('newer')}
        className={buttonClass}
      >
        <ChevronDown className="size-4" />
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label={t('close')}
        title={t('close')}
        className={buttonClass}
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
