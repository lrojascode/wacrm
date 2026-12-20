'use client';

import { FileText, Trophy, XCircle, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { DealChatState } from '@/lib/deals/state';
import { cn } from '@/lib/utils';

interface DealStateButtonsProps {
  state: DealChatState;
  /** False while the contact's deal is loading. */
  loaded: boolean;
  canWrite: boolean;
  busy: boolean;
  onQuoting: () => void;
  onWon: () => void;
  onLost: () => void;
  className?: string;
}

const BASE =
  'relative inline-flex min-h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md border px-2 text-xs font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring disabled:opacity-50 pointer-coarse:min-h-9 pointer-coarse:after:absolute pointer-coarse:after:-inset-y-1 pointer-coarse:after:inset-x-0';
const IDLE =
  'border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground';
const PRESSED = {
  quoting: 'border-warning bg-warning/15 text-warning',
  won: 'border-success bg-success/15 text-success',
  lost: 'border-destructive bg-destructive/10 text-destructive',
} as const;
const ICONS: Record<keyof typeof PRESSED, LucideIcon> = {
  quoting: FileText,
  won: Trophy,
  lost: XCircle,
};

/** Quoting, Won and Lost: the deal's state, set from the chat. */
export function DealStateButtons(props: DealStateButtonsProps) {
  const t = useTranslations('Deals.actions');
  const disabled = !props.canWrite || !props.loaded || props.busy;
  const actions = {
    quoting: props.onQuoting,
    won: props.onWon,
    lost: props.onLost,
  };
  return (
    // Safari shows no title on a disabled button: the wrapper carries it.
    <span
      title={props.canWrite ? undefined : t('readOnly')}
      className={cn('flex min-w-0', props.className)}
    >
      <div
        role="group"
        aria-label={t('groupLabel')}
        className="flex min-w-0 flex-1 gap-1"
      >
        {(['quoting', 'won', 'lost'] as const).map((name) => {
          const Icon = ICONS[name];
          const pressed = props.state === name;
          return (
            <button
              key={name}
              type="button"
              aria-pressed={pressed}
              disabled={disabled}
              onClick={actions[name]}
              className={cn(BASE, pressed ? PRESSED[name] : IDLE)}
            >
              <Icon aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">{t(name)}</span>
            </button>
          );
        })}
      </div>
    </span>
  );
}
