'use client';

import { ExternalLink } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { usePhoneHealth } from '@/hooks/use-phone-health';
import type { QualityRating } from '@/lib/whatsapp/phone-health';

const LIMITS_URL =
  'https://business.facebook.com/latest/whatsapp_manager/messaging_limits';

const QUALITY_COLOR: Record<QualityRating, string> = {
  GREEN: 'text-success',
  YELLOW: 'text-warning',
  RED: 'text-destructive',
  UNKNOWN: 'text-muted-foreground',
};

/** `card` for Settings; `line` for a one-line summary elsewhere. */
export function NumberHealth({ variant }: { variant: 'card' | 'line' }) {
  const t = useTranslations('WhatsappHealth');
  const format = useFormatter();
  const { health, failed } = usePhoneHealth();
  const card = variant === 'card';

  if (health?.state === 'not_connected') return null;
  if (!health && !failed && !card) return null;

  const frame = (children: React.ReactNode) =>
    card ? (
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">{children}</CardContent>
      </Card>
    ) : (
      <div className="space-y-1 text-sm">{children}</div>
    );

  if (!health && !failed)
    return frame(
      <p role="status" className="text-muted-foreground">
        {t('loading')}
      </p>
    );

  if (health?.state !== 'ok')
    return frame(
      <p className="text-muted-foreground">
        {health?.reason === 'access' ? t('accessLost') : t('unavailable')}
      </p>
    );

  const quality = (
    <span className={`font-medium ${QUALITY_COLOR[health.quality]}`}>
      {t(`quality.${health.quality}`)}
    </span>
  );
  const limit =
    health.limit?.kind === 'tier'
      ? t('limit.tier', { count: health.limit.perDay })
      : health.limit
        ? t('limit.unlimited')
        : t('limit.unknown');
  const attention = health.line === 'attention' && (
    <p className="text-warning">{t('lineAttention')}</p>
  );

  if (!card)
    return frame(
      <>
        <p className="text-muted-foreground">
          {quality} · {limit}
        </p>
        {attention}
      </>
    );

  return frame(
    <>
      <p>{quality}</p>
      <p className="text-foreground">{limit}</p>
      {attention}
      <p className="text-muted-foreground">{t('limitHelp')}</p>
      <p className="text-muted-foreground text-xs">
        {t(health.stale ? 'checkedStale' : 'checked', {
          time: format.dateTime(new Date(health.checkedAt), {
            dateStyle: 'medium',
            timeStyle: 'short',
          }),
        })}
      </p>
      <a
        href={LIMITS_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="text-primary inline-flex items-center gap-1 underline underline-offset-2"
      >
        {t('openMeta')}
        <ExternalLink aria-hidden className="size-3.5" />
      </a>
    </>
  );
}
