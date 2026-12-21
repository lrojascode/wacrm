'use client';

import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

export interface QuoteStep {
  id: number;
  label: string;
}

interface QuoteStepperProps {
  /** Two steps in the first release, three once the review step exists. */
  steps: QuoteStep[];
  current: number;
  /** Ids of the steps that can be opened now. */
  reachable: number[];
  onSelect: (id: number) => void;
}

/** Step indicator: one button per step, the current one marked. */
export function QuoteStepper({
  steps,
  current,
  reachable,
  onSelect,
}: QuoteStepperProps) {
  const t = useTranslations('Quotes.builder');
  return (
    <ol
      aria-label={t('stepsLabel')}
      className="flex min-w-0 items-center gap-1"
    >
      {steps.map((step, index) => {
        const isCurrent = step.id === current;
        const passed = step.id < current;
        return (
          <li key={step.id} className="flex min-w-0 items-center gap-1">
            {index > 0 && (
              <span
                aria-hidden
                className="bg-border h-px w-4 shrink-0 sm:w-6"
              />
            )}
            <button
              type="button"
              disabled={!reachable.includes(step.id)}
              aria-current={isCurrent ? 'step' : undefined}
              onClick={() => onSelect(step.id)}
              className={cn(
                'focus-visible:ring-ring flex min-h-8 min-w-0 items-center gap-2 rounded-full px-2 text-sm outline-none focus-visible:ring-2 pointer-coarse:min-h-11',
                isCurrent
                  ? 'text-foreground font-semibold'
                  : 'text-muted-foreground',
                'disabled:cursor-not-allowed disabled:opacity-50'
              )}
            >
              <span
                aria-hidden
                className={cn(
                  'flex size-6 shrink-0 items-center justify-center rounded-full border text-xs',
                  isCurrent &&
                    'bg-primary text-primary-foreground border-primary',
                  passed && 'border-primary text-primary'
                )}
              >
                {passed ? <Check className="size-3.5" /> : step.id}
              </span>
              <span className="truncate">{step.label}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
