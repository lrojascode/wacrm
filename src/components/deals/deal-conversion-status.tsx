'use client';

import { useFormatter, useTranslations } from 'next-intl';

import { Badge } from '@/components/ui/badge';
import { formatCurrency } from '@/lib/currency';

import { reasonText, type DealConversion } from './conversion-text';

/** Entre varias filas del mismo evento, la que manda: la enviada o en vuelo; si no, la más reciente. */
function governing(events: DealConversion[]): DealConversion | undefined {
  return (
    events.find((e) => e.status === 'sent') ??
    events.find((e) => e.status === 'unknown') ??
    events.find((e) => e.status === 'sending') ??
    events[events.length - 1]
  );
}

/** Qué pasó con el aviso de la venta del negocio. No pinta nada si no hay envíos. */
export function DealConversionStatus({ events }: { events: DealConversion[] }) {
  const t = useTranslations('Conversions.deal');
  const tReason = useTranslations('Conversions.reason');
  const format = useFormatter();
  if (events.length === 0) return null;

  const date = (e: DealConversion) =>
    format.dateTime(new Date(e.sent_at ?? e.occurred_at), {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  const reason = (e: DealConversion) =>
    reasonText(e, (key, values) => tReason(key, values));

  const purchase = governing(events.filter((e) => e.event_name === 'Purchase'));
  const lead = governing(
    events.filter((e) => e.event_name === 'QualifiedLead')
  );

  const lines: { key: string; text: string; note?: string; test: boolean }[] =
    [];
  if (purchase) {
    const e = purchase;
    const base = { key: e.id, test: e.test_event };
    switch (e.status) {
      case 'sent':
        lines.push({
          ...base,
          text: t('sent', {
            date: date(e),
            amount: formatCurrency(Number(e.value), e.currency ?? undefined),
          }),
          note: t('sentNote'),
        });
        break;
      case 'pending':
        lines.push({
          ...base,
          text:
            e.attempts > 0
              ? t('retrying', {
                  time: format.dateTime(new Date(e.next_attempt_at), {
                    timeStyle: 'short',
                  }),
                })
              : t('pending'),
        });
        break;
      case 'sending':
        lines.push({ ...base, text: t('pending') });
        break;
      case 'skipped':
        lines.push({ ...base, text: t('skipped', { reason: reason(e) }) });
        break;
      case 'cancelled':
        lines.push({ ...base, text: t('cancelled') });
        break;
      case 'failed':
        lines.push({
          ...base,
          text: t('failed', { reason: reason(e) }),
          note: t('ownerHint'),
        });
        break;
      case 'unknown':
        lines.push({ ...base, text: t('unknown'), note: t('ownerHint') });
        break;
    }
  }
  if (lead?.status === 'sent') {
    lines.push({
      key: lead.id,
      text: t('leadSent', { date: date(lead) }),
      test: lead.test_event,
    });
  }
  if (lines.length === 0) return null;

  return (
    <div className="border-border bg-muted/40 space-y-1 rounded-lg border px-3 py-2 text-xs">
      {lines.map((line) => (
        <div key={line.key}>
          <p>
            {line.text}
            {line.test && (
              <Badge variant="outline" className="ml-2">
                {t('testBadge')}
              </Badge>
            )}
          </p>
          {line.note && <p className="text-muted-foreground">{line.note}</p>}
        </div>
      ))}
    </div>
  );
}
