'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Download, Loader2 } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { LoadError } from '@/components/dashboard/load-error';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { formatCurrency } from '@/lib/currency';
import type { ListDimension } from '@/lib/reports/loss-math';
import type { LossDeal, LossDealsPage } from '@/lib/reports/losses';
import { downloadLossCsv } from './download-loss-csv';

const PAGE = 50;

interface LossDealsSheetProps {
  /** `null`: cerrada. `dim` y `key` nulos: todos los perdidos del periodo. */
  open: { dim: ListDimension | null; key: string | null; name: string } | null;
  search: string;
  currency: string;
  onClose: () => void;
}

type State =
  | { status: 'loading'; rows: LossDeal[]; total: number }
  | { status: 'ready'; rows: LossDeal[]; total: number }
  | { status: 'failed'; rows: LossDeal[]; total: number };

export function LossDealsSheet({
  open,
  search,
  currency,
  onClose,
}: LossDealsSheetProps) {
  const t = useTranslations('Pipelines.losses');
  const format = useFormatter();
  const dim = open?.dim ?? null;
  const key = open?.key ?? null;
  const isOpen = open !== null;
  const filter =
    dim && key !== null
      ? `&dim=${encodeURIComponent(dim)}&key=${encodeURIComponent(key)}`
      : '';
  const [state, setState] = useState<State>({
    status: 'loading',
    rows: [],
    total: 0,
  });
  const [attempt, setAttempt] = useState(0);
  const [more, setMore] = useState(false);
  const counter = useRef(0);
  const controller = useRef<AbortController | null>(null);

  const load = useCallback(
    async (offset: number) => {
      controller.current?.abort();
      const own = new AbortController();
      controller.current = own;
      const id = ++counter.current;
      try {
        const response = await fetch(
          `/api/reports/losses/deals?${search}${filter}&limit=${PAGE}&offset=${offset}`,
          { cache: 'no-store', signal: own.signal }
        );
        if (id !== counter.current) return;
        if (!response.ok) {
          setState((current) => ({ ...current, status: 'failed' }));
          return;
        }
        const page = (await response.json()) as LossDealsPage;
        if (id !== counter.current) return;
        setState((current) => ({
          status: 'ready',
          total: page.total,
          rows: offset === 0 ? page.rows : [...current.rows, ...page.rows],
        }));
      } catch {
        if (id === counter.current)
          setState((current) => ({ ...current, status: 'failed' }));
      } finally {
        if (id === counter.current) setMore(false);
      }
    },
    [search, filter]
  );

  useEffect(() => {
    if (!isOpen) return;
    setState({ status: 'loading', rows: [], total: 0 });
    void load(0);
    return () => controller.current?.abort();
  }, [isOpen, load, attempt]);

  const params = new URLSearchParams(search);
  const exportFile = `perdidas-${params.get('from')}_${params.get('to')}.csv`;
  const reasonText = (deal: LossDeal) => deal.reason ?? t('reasonNone');
  const stageText = (deal: LossDeal) =>
    deal.stage_key === 'direct'
      ? t('stageDirect')
      : deal.stage_key === 'unknown' || !deal.stage
        ? t('stageUnknown')
        : deal.stage;
  const responseText = (deal: LossDeal) =>
    t.has(`response.${deal.response_key}`)
      ? t(`response.${deal.response_key}`)
      : deal.response_key;

  return (
    <Sheet open={isOpen} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        side="right"
        className="data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
      >
        <SheetHeader className="pr-12">
          <SheetTitle>
            {open?.dim && open.key !== null
              ? t('deals.title', { name: open.name })
              : t('deals.all')}
          </SheetTitle>
          <SheetDescription>
            {t('deals.count', { count: state.total })}
          </SheetDescription>
          <div className="pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                void downloadLossCsv(
                  `/api/reports/losses/export?${search}${filter}`,
                  exportFile,
                  {
                    failed: t('exportFailed'),
                    truncated: t('exportTruncated'),
                  }
                )
              }
            >
              <Download className="size-3.5" />
              {t('deals.export')}
            </Button>
          </div>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          {state.status === 'failed' ? (
            <LoadError
              message={t('deals.loadFailed')}
              retry={t('retry')}
              onRetry={() => setAttempt((n) => n + 1)}
            />
          ) : state.status === 'loading' && state.rows.length === 0 ? (
            <div className="text-muted-foreground flex justify-center py-10">
              <Loader2 className="size-5 animate-spin" aria-hidden />
            </div>
          ) : state.rows.length === 0 ? (
            <p className="text-muted-foreground py-6 text-center text-xs">
              {t('deals.empty')}
            </p>
          ) : (
            <>
              <ul>
                {state.rows.map((deal) => (
                  <li
                    key={deal.deal_id}
                    className="border-border/50 flex items-start justify-between gap-3 border-b py-3"
                  >
                    <div className="text-muted-foreground min-w-0 space-y-0.5 text-xs">
                      <p className="text-foreground text-sm font-medium">
                        {deal.title}
                      </p>
                      {deal.value > 0 && (
                        <p className="text-foreground">
                          {formatCurrency(
                            deal.value,
                            deal.currency || currency
                          )}
                        </p>
                      )}
                      {deal.contact && <p>{deal.contact}</p>}
                      <p>
                        {t('deals.closedAt')}{' '}
                        {format.dateTime(new Date(deal.closed_at), {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </p>
                      <p>
                        {t('deals.reason')} {reasonText(deal)}
                        {deal.reason_note ? ` «${deal.reason_note}»` : ''}
                      </p>
                      <p>
                        {t('deals.seller')} {deal.seller ?? t('unassigned')}
                      </p>
                      <p>
                        {t('deals.stage')} {stageText(deal)}
                      </p>
                      <p>
                        {t('deals.response')} {responseText(deal)}
                      </p>
                    </div>
                    {deal.conversation_id ? (
                      <Link
                        href={`/inbox/${deal.conversation_id}`}
                        aria-label={t('deals.openChatOf', {
                          name: deal.contact ?? deal.title,
                        })}
                        className="border-border text-foreground inline-flex min-h-9 shrink-0 items-center rounded-lg border px-3 text-xs font-medium"
                      >
                        {t('deals.openChat')}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground shrink-0 text-xs">
                        {t('deals.noChat')}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {state.rows.length < state.total && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  disabled={more}
                  onClick={() => {
                    setMore(true);
                    void load(state.rows.length);
                  }}
                >
                  {more ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  ) : null}
                  {t('deals.more')}
                </Button>
              )}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
