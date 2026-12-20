'use client';

import { useTranslations } from 'next-intl';
import { useAuth } from '@/hooks/use-auth';
import type { useContactDeal } from '@/hooks/use-contact-deal';
import { formatCurrency } from '@/lib/currency';
import { DealStateButtons } from './deal-state-buttons';

interface DealStatusBarProps {
  contactDeal: ReturnType<typeof useContactDeal>;
  canWrite: boolean;
  busy: boolean;
  onQuoting: () => void;
  onWon: () => void;
  onLost: () => void;
}

/** Below the chat header: the deal's state and its three buttons. */
export function DealStatusBar({ contactDeal, ...props }: DealStatusBarProps) {
  const t = useTranslations('Deals.actions');
  const { defaultCurrency } = useAuth();
  const current = contactDeal.current;
  return (
    <div
      data-testid="deal-status-bar"
      className="border-border bg-background lg:bg-card flex shrink-0 items-center gap-3 border-b px-2 py-1 lg:px-4 short:landscape:max-lg:hidden"
    >
      <DealStateButtons
        className="flex-1 sm:max-w-sm"
        state={contactDeal.state}
        loaded={contactDeal.loaded}
        {...props}
      />
      {current && (
        <span className="text-muted-foreground min-w-0 flex-1 truncate text-right text-xs max-sm:hidden">
          {t('summary', {
            amount: formatCurrency(
              Number(current.value) || 0,
              current.currency || defaultCurrency
            ),
            stage: current.stage?.name ?? '',
          })}
        </span>
      )}
    </div>
  );
}
