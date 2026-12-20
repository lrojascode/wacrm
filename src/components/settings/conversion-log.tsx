'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';

import { reasonText } from '@/components/deals/conversion-text';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  CONVERSION_STATUSES,
  type ConversionEventName,
  type ConversionLogItem,
  type ConversionStatus,
} from '@/lib/conversions/types';
import { formatCurrency } from '@/lib/currency';

const RETRY_ERRORS = ['expired', 'already_sent', 'not_retryable'] as const;

/** Ajustes → Ventas a anuncios: cada envío con su estado, su detalle técnico y su reintento. */
export function ConversionLog({ onRetried }: { onRetried: () => void }) {
  const t = useTranslations('Conversions.log');
  const tStatus = useTranslations('Conversions.status');
  const tEvent = useTranslations('Conversions.event');
  const tReason = useTranslations('Conversions.reason');
  const format = useFormatter();

  const [status, setStatus] = useState<ConversionStatus | ''>('');
  const [event, setEvent] = useState<ConversionEventName | ''>('');
  const [items, setItems] = useState<ConversionLogItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [loadingMore, setLoadingMore] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConversionLogItem | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  const query = useCallback(
    (cursor?: string) =>
      new URLSearchParams({
        ...(status && { status }),
        ...(event && { event }),
        ...(cursor && { cursor }),
      }).toString(),
    [status, event]
  );

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    setItems([]);
    setNextCursor(null);
    fetch(`/api/conversions/events?${query()}`, { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (cancelled) return;
        setItems(data.events);
        setNextCursor(data.next_cursor);
        setState('ready');
      })
      .catch(() => {
        if (!cancelled) setState('failed');
      });
    return () => {
      cancelled = true;
    };
  }, [query, reload]);

  async function loadMore() {
    if (!nextCursor) return;
    setLoadingMore(true);
    try {
      const response = await fetch(
        `/api/conversions/events?${query(nextCursor)}`,
        { cache: 'no-store' }
      );
      if (!response.ok) throw new Error();
      const data = await response.json();
      setItems((current) => [...current, ...data.events]);
      setNextCursor(data.next_cursor);
    } catch {
      toast.error(t('loadFailed'));
    } finally {
      setLoadingMore(false);
    }
  }

  async function retry(item: ConversionLogItem) {
    setRetrying(item.id);
    try {
      const response = await fetch(`/api/conversions/events/${item.id}/retry`, {
        method: 'POST',
      });
      if (response.ok) {
        toast.success(t('retryQueued'));
        setConfirm(null);
        onRetried();
        return;
      }
      const body = await response.json().catch(() => null);
      const code = response.status === 409 ? body?.code : null;
      toast.error(
        t(
          (RETRY_ERRORS as readonly string[]).includes(code)
            ? `retryErrors.${code as (typeof RETRY_ERRORS)[number]}`
            : 'retryErrors.failed'
        )
      );
      if (response.status === 409) setConfirm(null);
    } catch {
      toast.error(t('retryErrors.failed'));
    } finally {
      setRetrying(null);
    }
  }

  const when = (value: string) =>
    format.dateTime(new Date(value), {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  const amount = (item: ConversionLogItem) =>
    item.value !== null
      ? formatCurrency(Number(item.value), item.currency ?? undefined)
      : '—';
  const reason = (item: ConversionLogItem) =>
    reasonText(item, (key, values) => tReason(key, values));

  const filtered = status !== '' || event !== '';

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2 text-sm">
          <select
            aria-label={t('filterStatus')}
            className="bg-background rounded border p-1.5"
            value={status}
            onChange={(e) => setStatus(e.target.value as ConversionStatus | '')}
          >
            <option value="">{t('filterAll')}</option>
            {CONVERSION_STATUSES.map((value) => (
              <option key={value} value={value}>
                {tStatus(value)}
              </option>
            ))}
          </select>
          <select
            aria-label={t('filterEvent')}
            className="bg-background rounded border p-1.5"
            value={event}
            onChange={(e) =>
              setEvent(e.target.value as ConversionEventName | '')
            }
          >
            <option value="">{t('filterAll')}</option>
            <option value="Purchase">{tEvent('Purchase')}</option>
            <option value="QualifiedLead">{tEvent('QualifiedLead')}</option>
          </select>
        </div>

        {state === 'loading' && (
          <p
            role="status"
            className="text-muted-foreground flex items-center gap-2 text-sm"
          >
            <Loader2 className="size-4 animate-spin" />
            {t('loading')}
          </p>
        )}
        {state === 'failed' && (
          <p role="alert" className="flex items-center gap-2 text-sm">
            {t('loadFailed')}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setReload((n) => n + 1)}
            >
              {t('retryLoad')}
            </Button>
          </p>
        )}
        {state === 'ready' && items.length === 0 && (
          <p className="text-muted-foreground text-sm">
            {filtered ? t('emptyFiltered') : t('empty')}
          </p>
        )}

        {state === 'ready' && items.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('colWhen')}</TableHead>
                <TableHead>{t('colDeal')}</TableHead>
                <TableHead>{t('colEvent')}</TableHead>
                <TableHead>{t('colAmount')}</TableHead>
                <TableHead>{t('colAd')}</TableHead>
                <TableHead>{t('colStatus')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <Fragment key={item.id}>
                  <TableRow>
                    <TableCell>{when(item.occurred_at)}</TableCell>
                    <TableCell>{item.deal_title ?? t('dealDeleted')}</TableCell>
                    <TableCell>
                      {tEvent(item.event_name)}
                      {item.test_event && (
                        <Badge variant="outline" className="ml-2">
                          {t('testBadge')}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>{amount(item)}</TableCell>
                    <TableCell className="wrap-anywhere">
                      {item.ad_headline ?? '—'}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          item.status === 'sent'
                            ? 'default'
                            : item.status === 'failed' ||
                                item.status === 'unknown'
                              ? 'destructive'
                              : 'secondary'
                        }
                      >
                        {tStatus(item.status)}
                      </Badge>
                      <div className="text-muted-foreground text-xs">
                        {item.reason && <p>{reason(item)}</p>}
                        {item.status === 'pending' && item.attempts > 0 && (
                          <p>
                            {t('nextAttempt', {
                              time: when(item.next_attempt_at),
                            })}
                          </p>
                        )}
                        {item.attempts > 1 && (
                          <p>{t('attempts', { count: item.attempts })}</p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="space-x-1 whitespace-nowrap">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-expanded={openId === item.id}
                        onClick={() =>
                          setOpenId(openId === item.id ? null : item.id)
                        }
                      >
                        {t('details')}
                      </Button>
                      {item.can_retry && item.status === 'failed' && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={retrying === item.id}
                          onClick={() => void retry(item)}
                        >
                          {t('retry')}
                        </Button>
                      )}
                      {item.can_retry && item.status === 'unknown' && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setConfirm(item)}
                        >
                          {t('resend')}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                  {openId === item.id && (
                    <TableRow className="bg-muted/40">
                      <TableCell colSpan={7} className="space-y-2">
                        {item.request_body != null && (
                          <div>
                            <p className="text-xs font-medium">
                              {t('requestBody')}
                            </p>
                            <pre className="overflow-x-auto text-xs">
                              {JSON.stringify(item.request_body, null, 2)}
                            </pre>
                          </div>
                        )}
                        {item.response_body != null && (
                          <div>
                            <p className="text-xs font-medium">
                              {t('responseBody')}
                            </p>
                            <pre className="overflow-x-auto text-xs">
                              {JSON.stringify(item.response_body, null, 2)}
                            </pre>
                          </div>
                        )}
                        {item.error_code !== null && (
                          <p className="text-xs">
                            {t('metaError', {
                              code:
                                item.error_subcode !== null
                                  ? `${item.error_code}/${item.error_subcode}`
                                  : item.error_code,
                            })}
                          </p>
                        )}
                        {item.provider_trace && (
                          <p className="text-xs">
                            {t('trace', { id: item.provider_trace })}
                          </p>
                        )}
                        {item.http_status !== null && (
                          <p className="text-xs">
                            {t('httpStatus', { status: item.http_status })}
                          </p>
                        )}
                        {item.detail && (
                          <p className="font-mono text-xs">{item.detail}</p>
                        )}
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        )}

        {nextCursor && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loadingMore}
            onClick={() => void loadMore()}
          >
            {t('loadMore')}
          </Button>
        )}
      </CardContent>

      <Dialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open && !retrying) setConfirm(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('resendConfirmTitle')}</DialogTitle>
            <DialogDescription>
              {confirm &&
                t('resendConfirmBody', {
                  amount: amount(confirm),
                  date: format.dateTime(new Date(confirm.occurred_at), {
                    dateStyle: 'medium',
                  }),
                })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={retrying !== null}
              onClick={() => setConfirm(null)}
            >
              {t('cancel')}
            </Button>
            <Button
              type="button"
              disabled={retrying !== null}
              onClick={() => confirm && void retry(confirm)}
            >
              {t('resendConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
