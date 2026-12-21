'use client';

import { useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatDocMoney } from '@/lib/quotes/money';
import { formatLocalStamp, quoteNumberLabel } from '@/lib/quotes/status';
import type { Quote } from '@/lib/quotes/types';

/** Lo que `accept_quote` cuenta del negocio (§4.3.3). */
interface AcceptDeal {
  deal?:
    | 'created'
    | 'updated'
    | 'currency_mismatch'
    | 'no_pipeline'
    | 'no_contact'
    | string;
  deal_value?: number | null;
}

interface AcceptQuoteDialogProps {
  quote: Quote;
  contactName: string;
  /** La cotización se muestra como vencida: se avisa, pero se puede aceptar. */
  expired: boolean;
  onClose: () => void;
  /** Terminó bien: quien lo abre recarga cotizaciones y negocios. */
  onDone: () => void;
}

/** «Marcar aceptada» (§4.5.5). */
export function AcceptQuoteDialog({
  quote,
  contactName,
  expired,
  onClose,
  onDone,
}: AcceptQuoteDialogProps) {
  const t = useTranslations('Quotes.accept');
  const tErrors = useTranslations('Quotes.errors');
  const locale = useLocale();
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);

  const format = (amount: number) => {
    try {
      return formatDocMoney(amount, quote.currency);
    } catch {
      return String(amount);
    }
  };
  const doc = quote.doc_settings ?? {};
  const date = formatLocalStamp(
    doc.valid_until_local,
    locale,
    doc.validity_unit ?? 'days'
  );
  const errorText = (code: string | null | undefined) =>
    code && code !== 'meta_error' && tErrors.has(code as never)
      ? tErrors(code as never)
      : tErrors('generic');

  async function confirm() {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    try {
      const response = await fetch(`/api/quotes/${quote.id}/accept`, {
        method: 'POST',
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        toast.error(
          errorText(
            response.status === 429 ? 'rate_limited' : (body?.code as string)
          )
        );
        return;
      }
      const deal = (body?.deal ?? {}) as AcceptDeal;
      switch (deal.deal) {
        case 'created':
          toast.success(t('doneCreated'));
          break;
        case 'updated':
          toast.success(
            t('doneUpdated', { amount: format(Number(deal.deal_value) || 0) })
          );
          break;
        case 'currency_mismatch':
          toast.warning(t('doneCurrencyMismatch'));
          break;
        case 'no_pipeline':
          toast.warning(t('doneNoPipeline'));
          break;
        case 'no_contact':
          toast.warning(t('doneNoContact'));
          break;
        default:
          toast.success(t('doneCreated'));
      }
      onDone();
    } catch {
      toast.error(errorText(null));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  const number = quoteNumberLabel(quote, '') || String(quote.number ?? '');
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('title', { number })}</DialogTitle>
          <DialogDescription>
            {t('body', {
              total: format(quote.total),
              contact: contactName,
            })}
          </DialogDescription>
        </DialogHeader>
        {expired && (
          <p role="status" className="text-sm text-amber-600">
            {t('expiredWarning', { date })}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onClose}
          >
            {t('cancel')}
          </Button>
          <Button
            type="button"
            disabled={saving}
            onClick={() => void confirm()}
          >
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {saving ? t('saving') : t('confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
