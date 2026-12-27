'use client';

import { useState } from 'react';
import { MessageTemplate } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ArrowLeft, Send, Loader2, Users, Save } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { AudienceConfig } from './audience';
import { AudienceCountError } from './audience-count-error';
import { useAudienceCount } from './use-audience-count';
import { usePhoneHealth } from '@/hooks/use-phone-health';
import { campaignWarnings } from '@/lib/whatsapp/phone-health';

interface Step4Props {
  name: string;
  onNameChange: (name: string) => void;
  template: MessageTemplate;
  audience: AudienceConfig;
  /** Receives the number of recipients shown in the confirmation. */
  onSend: (confirmedRecipients: number) => void;
  onSaveDraft?: () => void;
  onBack: () => void;
  isProcessing: boolean;
}

export function Step4ScheduleSend({
  name,
  onNameChange,
  template,
  audience,
  onSend,
  onSaveDraft,
  onBack,
  isProcessing,
}: Step4Props) {
  const t = useTranslations('Broadcasts.wizard');
  const [showConfirm, setShowConfirm] = useState(false);
  // Counted again after every attempt, so a retry confirms a fresh number.
  const reach = useAudienceCount(audience, !isProcessing);
  const canSend = Boolean(name.trim()) && !isProcessing && Boolean(reach.count);

  const tHealth = useTranslations('WhatsappHealth');
  const { health } = usePhoneHealth();
  const warnings = campaignWarnings(health, reach.count ?? 0);
  const perDay =
    health?.state === 'ok' && health.limit?.kind === 'tier'
      ? health.limit.perDay
      : 0;

  const audienceLabel =
    audience.type === 'all'
      ? t('scheduleSend.audienceAll')
      : audience.type === 'tags'
        ? t('scheduleSend.audienceTags')
        : t('scheduleSend.audienceField');

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-foreground text-lg font-semibold">
          {t('scheduleSend.title')}
        </h2>
        <p className="text-muted-foreground mt-1 text-sm">
          {t('scheduleSend.subtitle')}
        </p>
      </div>

      {/* Broadcast Name */}
      <Field
        label={t('scheduleSend.broadcastName')}
        labelClassName="text-sm text-foreground"
        required
      >
        {(control) => (
          <Input
            {...control}
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder={t('scheduleSend.broadcastNamePlaceholder')}
            className="bg-muted text-foreground placeholder:text-muted-foreground"
          />
        )}
      </Field>

      {/* Summary Card */}
      <div className="border-border bg-card/50 space-y-3 rounded-xl border p-4">
        <p className="text-foreground text-sm font-medium">
          {t('scheduleSend.summary')}
        </p>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-muted-foreground text-xs">
              {t('scheduleSend.template')}
            </p>
            <p className="text-foreground">{template.name}</p>
          </div>
          <div>
            <p className="text-muted-foreground text-xs">
              {t('scheduleSend.audience')}
            </p>
            <p className="text-foreground">{audienceLabel}</p>
          </div>
          <div>
            <p className="text-muted-foreground text-xs">
              {t('scheduleSend.estimatedReach')}
            </p>
            <div className="flex items-center gap-1.5">
              {reach.failed ? (
                <AudienceCountError onRetry={reach.retry} />
              ) : reach.count === null ? (
                <Loader2
                  aria-label={t('audienceCount.calculating')}
                  className="text-primary h-3 w-3 animate-spin"
                />
              ) : (
                <>
                  <Users className="text-primary h-3.5 w-3.5" />
                  <p className="text-foreground font-medium">
                    {t('audienceCount.recipients', { count: reach.count })}
                  </p>
                </>
              )}
            </div>
          </div>
          <div>
            <p className="text-muted-foreground text-xs">
              {t('scheduleSend.language')}
            </p>
            <p className="text-foreground">{template.language ?? 'en_US'}</p>
          </div>
        </div>
        {reach.count === 0 && (
          <p role="alert" className="text-destructive text-xs">
            {t('scheduleSend.noRecipients')}
          </p>
        )}
      </div>

      {warnings.length > 0 && (
        <div
          role="status"
          className="border-warning/40 bg-warning/10 text-warning space-y-1 rounded-xl border p-4 text-sm"
        >
          {warnings.map((warning) => (
            <p key={warning}>
              {tHealth(`warning.${warning}`, {
                recipients: reach.count ?? 0,
                limit: perDay,
              })}
            </p>
          ))}
        </div>
      )}

      {isProcessing && (
        <div
          role="status"
          className="border-primary/20 bg-primary/5 flex items-center gap-2 rounded-xl border p-4"
        >
          <Loader2 className="text-primary h-4 w-4 animate-spin" />
          <p className="text-foreground text-sm font-medium">
            {t('scheduleSend.sending')}
          </p>
        </div>
      )}

      <div className="border-border flex flex-wrap items-center justify-between gap-2 border-t pt-4">
        <Button
          variant="outline"
          onClick={onBack}
          disabled={isProcessing}
          className="border-border text-muted-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('back')}
        </Button>

        <div className="flex items-center gap-2">
          {onSaveDraft && (
            <Button
              variant="outline"
              onClick={onSaveDraft}
              disabled={!name.trim() || isProcessing}
              className="border-border text-muted-foreground hover:bg-muted disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {t('scheduleSend.saveDraft')}
            </Button>
          )}

          <Dialog open={showConfirm} onOpenChange={setShowConfirm}>
            <DialogTrigger
              render={
                <Button
                  disabled={!canSend}
                  className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                />
              }
            >
              <Send className="h-4 w-4" />
              {t('scheduleSend.sendNow')}
            </DialogTrigger>
            <DialogContent className="border-border bg-popover sm:max-w-md">
              <DialogHeader>
                <DialogTitle className="text-popover-foreground">
                  {t('scheduleSend.confirmTitle')}
                </DialogTitle>
                <DialogDescription className="text-muted-foreground">
                  {t.rich('scheduleSend.confirmDescription', {
                    count: reach.count ?? 0,
                    template: template.name,
                    strong: (chunks) => (
                      <span className="text-popover-foreground font-medium">
                        {chunks}
                      </span>
                    ),
                  })}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => setShowConfirm(false)}
                  className="border-border text-muted-foreground"
                >
                  {t('cancel')}
                </Button>
                <Button
                  disabled={!canSend}
                  onClick={() => {
                    setShowConfirm(false);
                    if (reach.count) onSend(reach.count);
                  }}
                  className="bg-primary text-primary-foreground hover:bg-primary/90"
                >
                  <Send className="h-4 w-4" />
                  {t('scheduleSend.sendNow')}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>
    </div>
  );
}
