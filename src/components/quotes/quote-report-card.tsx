'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTimeZone, useTranslations } from 'next-intl';
import { createClient } from '@/lib/supabase/client';
import { formatDocMoney } from '@/lib/quotes/money';
import { todayIn } from '@/lib/quotes/status';
import { LoadError } from '@/components/dashboard/load-error';
import { Skeleton } from '@/components/dashboard/skeleton';
import { cn } from '@/lib/utils';

interface ReportRow {
  user_id: string | null;
  currency: string;
  sent: number;
  sent_amount: number | string;
  accepted: number;
  accepted_amount: number | string;
}

const RANGES = [
  { days: 7, key: 'range7' },
  { days: 30, key: 'range30' },
  { days: 90, key: 'range90' },
] as const;

/** AAAA-MM-DD menos `days` días; aritmética en UTC, sin horario de verano. */
function minusDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - days)).toISOString().slice(0, 10);
}

/** Cotizaciones enviadas y aceptadas por vendedor y moneda. */
export function QuoteReportCard() {
  const t = useTranslations('Quotes.report');
  const tDash = useTranslations('Dashboard.page');
  const timeZone = useTimeZone() ?? 'UTC';
  const [days, setDays] = useState<number>(30);
  const [rows, setRows] = useState<ReportRow[] | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [failed, setFailed] = useState(false);
  const [reloads, setReloads] = useState(0);

  const retry = useCallback(() => setReloads((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    setFailed(false);
    const to = todayIn(timeZone);
    const from = minusDays(to, days - 1);
    const supabase = createClient();
    (async () => {
      try {
        const [report, profiles] = await Promise.all([
          supabase.rpc('quote_report', { p_from: from, p_to: to }),
          supabase.from('profiles').select('user_id, full_name'),
        ]);
        if (cancelled) return;
        if (report.error) throw report.error;
        const map = new Map<string, string>();
        for (const p of (profiles.data ?? []) as {
          user_id: string;
          full_name: string | null;
        }[]) {
          if (p.full_name) map.set(p.user_id, p.full_name);
        }
        setNames(map);
        setRows((report.data ?? []) as ReportRow[]);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [days, timeZone, reloads]);

  return (
    <section className="border-border bg-card rounded-xl border">
      <header className="border-border flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4">
        <h2 className="text-foreground text-sm font-semibold">{t('title')}</h2>
        <div className="flex gap-1" role="group" aria-label={t('title')}>
          {RANGES.map((r) => (
            <button
              key={r.days}
              type="button"
              aria-pressed={days === r.days}
              onClick={() => setDays(r.days)}
              className={cn(
                'rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap',
                days === r.days
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'border-border text-muted-foreground hover:text-foreground'
              )}
            >
              {t(r.key)}
            </button>
          ))}
        </div>
      </header>
      <div className="p-5">
        {failed ? (
          <LoadError
            message={t('loadFailed')}
            retry={tDash('retry')}
            onRetry={retry}
          />
        ) : rows === null ? (
          <div className="space-y-2" aria-busy="true">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('empty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-muted-foreground text-left text-xs">
                  <th className="py-2 pr-3 font-medium">{t('seller')}</th>
                  <th className="px-3 py-2 text-right font-medium">
                    {t('sent')}
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    {t('accepted')}
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    {t('rate')}
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    {t('sentAmount')}
                  </th>
                  <th className="py-2 pl-3 text-right font-medium">
                    {t('acceptedAmount')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={`${r.user_id ?? 'none'}-${r.currency}`}
                    className="border-border border-t tabular-nums"
                  >
                    <td className="py-2 pr-3">
                      {(r.user_id && names.get(r.user_id)) || t('noSeller')}
                    </td>
                    <td className="px-3 py-2 text-right">{r.sent}</td>
                    <td className="px-3 py-2 text-right">{r.accepted}</td>
                    <td className="px-3 py-2 text-right">
                      {r.sent === 0
                        ? '—'
                        : `${Math.round((r.accepted / r.sent) * 100)}%`}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {formatDocMoney(r.sent_amount, r.currency)}
                    </td>
                    <td className="py-2 pl-3 text-right">
                      {formatDocMoney(r.accepted_amount, r.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
