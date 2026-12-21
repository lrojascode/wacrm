'use client';

import { useId, useState } from 'react';
import { FileText, Loader2, MoreHorizontal, Plus } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { announceDealChange } from '@/lib/deals/events';
import { useAuth } from '@/hooks/use-auth';
import { useContactQuotes } from '@/hooks/use-contact-quotes';
import { useQuoteSettings } from '@/hooks/use-quote-settings';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import { formatDocMoney } from '@/lib/quotes/money';
import {
  effectiveStatus,
  formatLocalStamp,
  quoteNumberLabel,
} from '@/lib/quotes/status';
import type { Quote, QuoteDisplayStatus } from '@/lib/quotes/types';
import { createClient } from '@/lib/supabase/client';
import { AcceptQuoteDialog } from './accept-quote-dialog';
import { QuoteBuilderDialog } from './quote-builder-dialog';

export type QuoteAction =
  | 'continue'
  | 'delete'
  | 'sendAction'
  | 'editAction'
  | 'viewFile'
  | 'resend'
  | 'accept'
  | 'unaccept'
  | 'duplicate'
  | 'void';

interface ActionContext {
  hasNumber: boolean;
  hasFile: boolean;
  /** La cotización sigue teniendo un chat desde el que trabajar. */
  hasConversation: boolean;
  canWrite: boolean;
  /** Puede cambiar negocios (`pipeline.write`): hace falta para aceptar. */
  canAccept: boolean;
}

/** Qué se puede hacer con una cotización según el estado que se muestra (§4.5.4). */
export function quoteActions(
  status: QuoteDisplayStatus,
  context: ActionContext
): QuoteAction[] {
  const { hasNumber, hasFile, hasConversation, canWrite, canAccept } = context;
  const table: Record<QuoteDisplayStatus, QuoteAction[]> = {
    draft: hasNumber ? ['continue', 'void'] : ['continue', 'delete'],
    issued: ['sendAction', 'editAction', 'viewFile', 'void'],
    sent: ['viewFile', 'resend', 'accept', 'duplicate', 'void'],
    expired: ['viewFile', 'resend', 'accept', 'duplicate', 'void'],
    accepted: ['viewFile', 'resend', 'unaccept', 'duplicate'],
    voided: ['viewFile', 'duplicate'],
  };
  const needsChat: QuoteAction[] = [
    'continue',
    'sendAction',
    'editAction',
    'resend',
    'duplicate',
  ];
  return table[status].filter((action) => {
    if (action === 'viewFile') return hasFile;
    if (!canWrite) return false;
    if ((action === 'accept' || action === 'unaccept') && !canAccept)
      return false;
    return hasConversation || !needsChat.includes(action);
  });
}

interface ContactQuotesProps {
  contact: { id: string; name?: string | null; phone?: string | null };
  conversationId: string | undefined;
  /** El negocio del contacto cambió (PR 6: aceptar). */
  onDealChanged?: () => void;
}

interface BuilderTarget {
  quoteId: string | null;
  startAt: 'products' | 'review';
}

/** Las cotizaciones del contacto, en su ficha, con lo que se puede hacer con cada una. */
export function ContactQuotes({
  contact,
  conversationId,
  onDealChanged,
}: ContactQuotesProps) {
  const t = useTranslations('Quotes.list');
  const tStatus = useTranslations('Quotes.status');
  const tErrors = useTranslations('Quotes.errors');
  const locale = useLocale();
  const reasonId = useId();
  const { isViewer } = useAuth();
  const { can } = useWorkspacePermissions();
  const canWrite = can('conversations.write') && !isViewer;
  const canAccept = can('pipeline.write');
  const { quotes, failed, reload } = useContactQuotes(contact.id);
  const { settings } = useQuoteSettings();
  const [builder, setBuilder] = useState<BuilderTarget | null>(null);
  const [voiding, setVoiding] = useState<Quote | null>(null);
  const [reason, setReason] = useState('');
  const [accepting, setAccepting] = useState<{
    quote: Quote;
    expired: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const errorText = (code: string | null | undefined) =>
    code && code !== 'meta_error' && tErrors.has(code as never)
      ? tErrors(code as never)
      : tErrors('generic');

  async function call(
    url: string,
    init: RequestInit
  ): Promise<{ ok: boolean; body: Record<string, unknown> | null }> {
    try {
      const response = await fetch(url, init);
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        toast.error(
          errorText(
            response.status === 429 ? 'rate_limited' : (body?.code as string)
          )
        );
        return { ok: false, body };
      }
      return { ok: true, body };
    } catch {
      toast.error(errorText(null));
      return { ok: false, body: null };
    }
  }

  async function remove(quote: Quote) {
    setBusy(true);
    const { ok } = await call(`/api/quotes/${quote.id}`, { method: 'DELETE' });
    setBusy(false);
    if (!ok) return;
    toast.success(t('deleted'));
    reload();
  }

  async function confirmVoid() {
    if (!voiding) return;
    setBusy(true);
    const { ok } = await call(`/api/quotes/${voiding.id}/void`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: reason.trim() }),
    });
    setBusy(false);
    if (!ok) return;
    toast.success(t('voided'));
    setVoiding(null);
    setReason('');
    reload();
  }

  async function duplicate(quote: Quote) {
    if (!conversationId) return;
    setBusy(true);
    const { ok, body } = await call(`/api/quotes/${quote.id}/duplicate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversation_id: conversationId }),
    });
    setBusy(false);
    if (!ok) return;
    toast.success(t('duplicated'));
    const dropped = Number(body?.dropped_lines) || 0;
    if (dropped > 0) toast.success(t('droppedLines', { count: dropped }));
    reload();
    const created = body?.quote as { id?: string } | undefined;
    if (created?.id) setBuilder({ quoteId: created.id, startAt: 'products' });
  }

  function dealChanged() {
    reload();
    onDealChanged?.();
    announceDealChange(contact.id);
  }

  async function unaccept(quote: Quote) {
    if (!window.confirm(t('unacceptConfirm'))) return;
    setBusy(true);
    const { ok } = await call(`/api/quotes/${quote.id}/accept`, {
      method: 'DELETE',
    });
    setBusy(false);
    if (!ok) return;
    toast.success(t('unaccepted'));
    dealChanged();
  }

  function viewFile(quote: Quote) {
    if (!quote.file_path) return;
    const url = createClient()
      .storage.from('chat-media')
      .getPublicUrl(quote.file_path).data.publicUrl;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  function run(action: QuoteAction, quote: Quote) {
    switch (action) {
      case 'continue':
      case 'editAction':
        return setBuilder({ quoteId: quote.id, startAt: 'products' });
      case 'sendAction':
      case 'resend':
        return setBuilder({ quoteId: quote.id, startAt: 'review' });
      case 'viewFile':
        return viewFile(quote);
      case 'accept':
        return setAccepting({
          quote,
          expired: effectiveStatus(quote, new Date()) === 'expired',
        });
      case 'unaccept':
        return void unaccept(quote);
      case 'duplicate':
        return void duplicate(quote);
      case 'delete':
        return void remove(quote);
      case 'void':
        setReason('');
        return setVoiding(quote);
    }
  }

  const now = new Date();
  return (
    <div>
      <div className="text-muted-foreground flex items-center gap-2 px-1 text-xs font-medium tracking-wider uppercase">
        <FileText className="h-3 w-3" aria-hidden />
        {t('title')}
        {canWrite && conversationId && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => setBuilder({ quoteId: null, startAt: 'products' })}
            className="text-primary ml-auto tracking-normal normal-case"
          >
            <Plus />
            {t('new')}
          </Button>
        )}
      </div>
      <div className="mt-2 space-y-2">
        {failed ? (
          <p role="alert" className="text-destructive px-1 text-xs">
            {t('loadFailed')}
          </p>
        ) : quotes.length === 0 ? (
          <p className="text-muted-foreground px-1 text-xs">{t('empty')}</p>
        ) : (
          quotes.map((quote) => {
            const status = effectiveStatus(quote, now);
            const number =
              quoteNumberLabel(quote, settings.number_prefix) || t('noNumber');
            const doc = quote.doc_settings ?? {};
            const date = formatLocalStamp(
              doc.valid_until_local,
              locale,
              doc.validity_unit ?? 'days'
            );
            const actions = quoteActions(status, {
              hasNumber: quote.number !== null,
              hasFile: Boolean(quote.file_path),
              hasConversation: Boolean(conversationId),
              canWrite,
              canAccept,
            });
            let total = String(quote.total);
            try {
              total = formatDocMoney(quote.total, quote.currency);
            } catch {
              /* moneda desconocida: se deja el número */
            }
            return (
              <div
                key={quote.id}
                className="bg-muted flex items-start gap-2 rounded-lg px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-foreground text-sm font-medium">
                      {number}
                    </span>
                    <Badge variant="secondary">{tStatus(status)}</Badge>
                  </div>
                  <p className="text-muted-foreground mt-0.5 text-xs tabular-nums">
                    {total}
                  </p>
                  {date && status === 'sent' && (
                    <p className="text-muted-foreground text-xs">
                      {t('validUntil', { date })}
                    </p>
                  )}
                  {date && status === 'expired' && (
                    <p className="text-muted-foreground text-xs">
                      {t('expiredOn', { date })}
                    </p>
                  )}
                </div>
                {actions.length > 0 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      disabled={busy}
                      aria-label={t('actions', { number })}
                      title={t('actions', { number })}
                      className="text-muted-foreground hover:text-foreground inline-flex size-7 shrink-0 items-center justify-center rounded-md disabled:opacity-50 pointer-coarse:size-11"
                    >
                      {busy ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                      ) : (
                        <MoreHorizontal className="size-4" aria-hidden />
                      )}
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      className="border-border bg-popover"
                    >
                      {actions.map((action) => (
                        <DropdownMenuItem
                          key={action}
                          onClick={() => run(action, quote)}
                        >
                          {t(action)}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            );
          })
        )}
      </div>

      {builder && conversationId && (
        <QuoteBuilderDialog
          key={`${builder.quoteId ?? 'new'}:${builder.startAt}`}
          open
          onOpenChange={(open) => {
            if (!open) setBuilder(null);
          }}
          conversationId={conversationId}
          contact={contact}
          quoteId={builder.quoteId}
          startAt={builder.startAt}
          onChanged={reload}
        />
      )}

      {accepting && (
        <AcceptQuoteDialog
          quote={accepting.quote}
          contactName={contact.name || contact.phone || ''}
          expired={accepting.expired}
          onClose={() => setAccepting(null)}
          onDone={() => {
            setAccepting(null);
            dealChanged();
          }}
        />
      )}

      <Dialog
        open={voiding !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setVoiding(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('voidTitle')}</DialogTitle>
            <DialogDescription>{t('voidBody')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor={reasonId} className="text-muted-foreground">
              {t('voidReason')}
            </Label>
            <Textarea
              id={reasonId}
              rows={2}
              maxLength={200}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setVoiding(null)}
            >
              {t('cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void confirmVoid()}
            >
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {t('voidConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
