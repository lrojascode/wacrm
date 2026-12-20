'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

// Los mismos cuatro colores que los botones del chat.
const COLOR = {
  open: 'bg-info',
  quoting: 'bg-warning',
  won: 'bg-success',
  lost: 'bg-destructive',
} as const;

export type DealDotState = keyof typeof COLOR;

/** Punto de color con el estado del negocio de un chat; dice el estado completo. */
export function DealStateDot({
  state,
  stage,
  className,
}: {
  state: DealDotState;
  stage: string;
  className?: string;
}) {
  const t = useTranslations('Deals.dot');
  const label = t(state, { stage });
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-deal-state={state}
      className={cn('size-2 shrink-0 rounded-full', COLOR[state], className)}
    />
  );
}
