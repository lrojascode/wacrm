'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { isClosingStage } from '@/components/pipelines/stages';
import { parseAmount } from '@/lib/deals/amount';
import { announceDealChange } from '@/lib/deals/events';
import { postDeal } from '@/lib/deals/client';
import { createClient } from '@/lib/supabase/client';
import { useDealConversions } from './use-deal-conversions';
import type { Deal, PipelineStage } from '@/types';

export interface DealTransition {
  action: 'won' | 'lost' | 'reopen';
  source: 'board' | 'form' | 'chat';
  /** Null only from the chat, when the contact has no open deal: the server creates one. */
  deal: Deal | null;
  /** From the chat: who the deal belongs to. The server closes their latest open deal. */
  contact?: {
    id: string;
    name: string;
    conversationId: string | null;
    currency: string;
  };
  stageId?: string;
  preset?: string;
}

type Reason = { id: string; label: string; allows_note: boolean };

export function DealTransitionDialog({
  transition,
  stages,
  onClose,
  onChanged,
}: {
  transition: DealTransition;
  stages: PipelineStage[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const { action, source, deal, contact, stageId } = transition;
  const t = useTranslations('Deals');
  const currency = deal?.currency || contact?.currency || 'USD';
  const contactId = deal?.contact_id ?? contact?.id ?? null;
  const [amount, setAmount] = useState(
    transition.preset ??
      (deal && Number(deal.value) > 0 ? String(deal.value) : '')
  );
  const [stage, setStage] = useState(stageId ?? '');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Reason[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [load, setLoad] = useState(0);
  const [recent, setRecent] = useState<{
    value: number;
    currency: string | null;
  }>();
  const [saving, setSaving] = useState(false);
  const [invalidAmount, setInvalidAmount] = useState<
    'required' | 'invalid' | 'too_large'
  >();
  const [requestId] = useState(() => crypto.randomUUID());
  const pending = useRef(false);
  // Quien reabre una venta ya enviada a anuncios lo lee antes de confirmar.
  const conversions = useDealConversions(
    deal?.id,
    action === 'reopen' && deal?.status === 'won'
  );
  const alreadySent = conversions.some(
    (e) =>
      e.event_name === 'Purchase' &&
      ['sent', 'sending', 'unknown'].includes(e.status)
  );
  const tConversions = useTranslations('Conversions.deal');

  // «Productos» sale de las cotizaciones aceptadas del negocio, si nadie escribió antes.
  const dealId = deal?.id;
  useEffect(() => {
    if (action !== 'won' || !dealId) return;
    let current = true;
    void Promise.resolve(
      createClient().rpc('quote_products_note', { p_deal: dealId })
    )
      .then(({ data }) => {
        if (!current || typeof data !== 'string' || !data) return;
        setNote((text) => (text === '' ? data.slice(0, 500) : text));
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [action, dealId]);

  useEffect(() => {
    if (action !== 'lost') return;
    const controller = new AbortController();
    fetch('/api/deals/loss-reasons', {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!controller.signal.aborted) setReasons(data.reasons);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [action, load]);

  const reload = () => {
    setReason(null);
    setReasons(null);
    setFailed(false);
    setLoad((n) => n + 1);
  };

  async function submit(reasonId?: string | null, allowRecent = false) {
    if (pending.current) return;
    const parsed = parseAmount(amount);
    if (action === 'won' && 'error' in parsed) {
      setInvalidAmount(parsed.error);
      return;
    }
    pending.current = true;
    setSaving(true);
    const payload = { request_id: requestId, source };
    const target =
      source === 'chat' && contact
        ? {
            contact_id: contact.id,
            expected_deal_id: deal?.id ?? null,
            conversation_id: contact.conversationId,
          }
        : { deal_id: deal?.id };
    const result = await (action === 'reopen'
      ? postDeal(`/api/deals/${deal?.id}/reopen`, {
          ...payload,
          stage_id: stage || null,
        })
      : postDeal(`/api/deals/${action}`, {
          ...payload,
          ...target,
          ...(action === 'won'
            ? {
                value: 'value' in parsed ? parsed.value : undefined,
                products_note: note.trim() || null,
                allow_recent: allowRecent,
              }
            : {
                reason_id: reasonId ?? null,
                reason_note:
                  reasonId && reasonId === reason ? note.trim() || null : null,
              }),
        }));
    pending.current = false;
    setSaving(false);
    if (result.ok) {
      const undo = async () => {
        const restored = await postDeal('/api/deals/undo', {
          transition_id: result.data.transition_id,
        });
        if (restored.ok) toast.success(t('toasts.undone'));
        else
          toast.error(
            t(
              restored.code === 'undo_expired'
                ? 'toasts.undoExpired'
                : restored.code === 'state_changed'
                  ? 'toasts.changed'
                  : 'toasts.failed'
            )
          );
        announceDealChange(contactId);
        onChanged();
      };
      if (action === 'reopen') toast.success(t('toasts.reopened'));
      else
        toast.success(
          t(action === 'won' ? 'toasts.wonDone' : 'toasts.lostDone'),
          {
            duration: 10000,
            action: { label: t('toasts.undo'), onClick: () => void undo() },
          }
        );
      onClose();
      announceDealChange(contactId);
      onChanged();
    } else if (result.code === 'recent_sale' && result.data?.recent) {
      setRecent(result.data.recent);
    } else if (result.code === 'deal_changed') {
      toast.error(t('toasts.changed'));
      onClose();
      onChanged();
    } else if (result.code === 'reason_not_found') {
      toast.error(t('lost.reasonGone'));
      reload();
    } else {
      toast.error(
        t(
          action === 'reopen' &&
            ['no_open_stage', 'stage_invalid'].includes(result.code)
            ? 'reopen.noStage'
            : ['no_pipeline', 'no_stage'].includes(result.code)
              ? 'actions.noPipeline'
              : 'toasts.failed'
        )
      );
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (action !== 'lost' || reason) void submit(reason, !!recent);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t(`${action}.title`)}</DialogTitle>
          <DialogDescription>
            {action === 'won'
              ? deal
                ? t('won.descriptionExisting', { title: deal.title })
                : t('won.descriptionNew', { contact: contact?.name ?? '' })
              : action === 'lost'
                ? deal
                  ? t('lost.description')
                  : `${t('lost.descriptionNew')} ${t('lost.description')}`
                : t('reopen.body', { title: deal?.title ?? '' })}
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={handleSubmit} className="space-y-3">
          {action === 'won' && (
            <>
              {recent && (
                <div
                  role="alert"
                  className="border-border rounded-lg border p-2"
                >
                  <p className="font-medium">{t('won.recentTitle')}</p>
                  <p>
                    {t('won.recentBody', {
                      amount: new Intl.NumberFormat(undefined, {
                        style: 'currency',
                        currency: recent.currency || currency,
                      }).format(recent.value),
                    })}
                  </p>
                </div>
              )}
              <label className="block">
                {t('won.amount')} · {currency}
                <Input
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value);
                    setInvalidAmount(undefined);
                  }}
                  inputMode="decimal"
                  disabled={saving}
                  placeholder={t('won.amountPlaceholder')}
                />
              </label>
              {invalidAmount && (
                <p role="alert" className="text-destructive">
                  {t(
                    invalidAmount === 'required'
                      ? 'won.amountRequired'
                      : invalidAmount === 'invalid'
                        ? 'won.amountInvalid'
                        : 'won.amountTooLarge'
                  )}
                </p>
              )}
              <label className="block">
                {t('won.products')}
                <Textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={500}
                  disabled={saving}
                />
              </label>
            </>
          )}
          {action === 'lost' && (
            <>
              {!reasons && !failed && <p role="status">{t('won.saving')}</p>}
              {failed && (
                <p role="alert">
                  {t('lost.loadFailed')}{' '}
                  <Button type="button" variant="ghost" onClick={reload}>
                    {t('lost.retry')}
                  </Button>
                </p>
              )}
              {reasons?.map((item) => (
                <Button
                  key={item.id}
                  className="w-full justify-start"
                  type="button"
                  variant={reason === item.id ? 'secondary' : 'outline'}
                  disabled={saving}
                  aria-pressed={reason === item.id}
                  onClick={() => {
                    if (item.allows_note) {
                      setReason(item.id);
                      setNote('');
                    } else void submit(item.id);
                  }}
                >
                  {item.label}
                </Button>
              ))}
              {reason && (
                <label className="block">
                  {t('lost.noteLabel')}
                  <Textarea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={300}
                    disabled={saving}
                  />
                </label>
              )}
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                onClick={() => void submit(null)}
              >
                {t('lost.noReason')}
              </Button>
            </>
          )}
          {action === 'reopen' &&
            (stageId ? (
              <p>
                {t('reopen.toStage', {
                  stage: stages.find((item) => item.id === stageId)?.name ?? '',
                })}
              </p>
            ) : (
              <label className="block">
                {t('reopen.stage')}
                <select
                  className="bg-background block w-full rounded border p-2"
                  value={stage}
                  disabled={saving}
                  onChange={(e) => setStage(e.target.value)}
                >
                  <option value="">{t('reopen.previousStage')}</option>
                  {stages
                    .filter((item) => !isClosingStage(item.id, stages))
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                </select>
              </label>
            ))}
          {action === 'reopen' && alreadySent && (
            <p
              role="note"
              className="border-warning/40 bg-warning/10 rounded-lg border px-3 py-2 text-xs"
            >
              {tConversions('reopenWarning')}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={onClose}
            >
              {t('won.cancel')}
            </Button>
            {(action !== 'lost' || reason) && (
              <Button type="submit" disabled={saving}>
                {t(
                  action === 'won'
                    ? recent
                      ? 'won.recentConfirm'
                      : 'won.confirm'
                    : action === 'lost'
                      ? 'lost.confirmWithNote'
                      : 'reopen.confirm'
                )}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
