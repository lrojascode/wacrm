'use client';

import type { ReactNode } from 'react';
import type { Deal, PipelineStage } from '@/types';
import { Calendar, Check, X } from 'lucide-react';
import { formatCurrency } from '@/lib/currency';
import { initials } from '@/lib/initials';
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/time-zone';
import { todayIn } from '@/lib/quotes/status';
import { cn } from '@/lib/utils';
import { useLocale, useTimeZone, useTranslations } from 'next-intl';

interface DealCardProps {
  deal: Deal;
  stage: PipelineStage | null;
  onEdit: (deal: Deal) => void;
  isOverlay?: boolean;
  /** The drag handle, next to the title. */
  handle?: ReactNode;
}

/** A close date is a day, not an instant: no time zone may move it. */
function formatDay(date: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(`${date.slice(0, 10)}T00:00:00Z`));
}

export function DealCard({
  deal,
  stage,
  onEdit,
  isOverlay,
  handle,
}: DealCardProps) {
  const t = useTranslations('Pipelines.card');
  const locale = useLocale();
  const today = todayIn(useTimeZone() ?? DEFAULT_TIME_ZONE);
  const overdue =
    (deal.status ?? 'open') === 'open' &&
    !!deal.expected_close_date &&
    deal.expected_close_date.slice(0, 10) < today;
  const contactLabel =
    deal.contact?.name ||
    deal.contact?.phone ||
    (deal.contact ? t('noPhone') : t('noContact'));
  const assigneeLabel = deal.assignee?.full_name || null;

  return (
    <article
      className={`group border-border/50 bg-muted/70 has-[[data-open-deal]:focus-visible]:ring-ring relative w-full rounded-xl border py-3 pr-3 pl-4 text-left shadow-sm transition has-[[data-open-deal]:focus-visible]:ring-3 ${
        isOverlay
          ? 'shadow-xl'
          : 'hover:border-border hover:bg-muted hover:shadow-lg motion-safe:hover:-translate-y-0.5'
      }`}
    >
      {/* 4px left accent bar using stage color */}
      <span
        aria-hidden
        className="absolute top-0 left-0 h-full w-1 rounded-l-xl"
        style={{ backgroundColor: stage?.color ?? '#94a3b8' }}
      />

      <div className="flex items-start justify-between gap-2">
        <h4 className="text-foreground min-w-0 flex-1 text-sm leading-snug font-semibold wrap-anywhere">
          {/* One control per card: the title opens it, and its area covers
              the whole card for the mouse and the finger. */}
          <button
            type="button"
            data-open-deal
            onClick={() => {
              if (!isOverlay) onEdit(deal);
            }}
            className="cursor-pointer text-left outline-none after:absolute after:inset-0 after:rounded-xl"
          >
            {deal.title}
          </button>
        </h4>
        {deal.status === 'won' && (
          <span className="bg-primary/15 text-primary inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold">
            <Check className="h-3 w-3" />
            {t('won')}
          </span>
        )}
        {deal.status === 'lost' && (
          <span className="bg-destructive/15 text-destructive inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold">
            <X className="h-3 w-3" />
            {t('lost')}
          </span>
        )}
        {handle}
      </div>

      {/* Contact row */}
      <div className="mt-2 flex items-center gap-2">
        <span
          aria-hidden
          className="bg-muted text-foreground flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold"
        >
          {initials(deal.contact?.name || deal.contact?.phone)}
        </span>
        <span className="text-muted-foreground truncate text-xs">
          {contactLabel}
        </span>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2">
        <span className="text-primary text-sm font-bold">
          {formatCurrency(deal.value, deal.currency)}
        </span>
        {deal.expected_close_date && (
          <span
            className={cn(
              'flex items-center gap-1 text-[11px]',
              overdue ? 'text-destructive font-medium' : 'text-muted-foreground'
            )}
          >
            <Calendar aria-hidden className="h-3 w-3" />
            {overdue
              ? t('overdue', {
                  date: formatDay(deal.expected_close_date, locale),
                })
              : formatDay(deal.expected_close_date, locale)}
          </span>
        )}
      </div>

      {assigneeLabel && (
        <div className="mt-2 flex items-center justify-end">
          <span
            title={assigneeLabel}
            role="img"
            aria-label={t('assignee', { name: assigneeLabel })}
            className="bg-primary/15 text-primary flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold"
          >
            {initials(assigneeLabel)}
          </span>
        </div>
      )}
    </article>
  );
}
