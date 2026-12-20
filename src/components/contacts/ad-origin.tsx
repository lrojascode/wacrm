'use client';

import { useEffect, useState } from 'react';
import { Megaphone } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

interface Origin {
  id: string;
  headline: string | null;
  occurred_at: string;
}

/** Último anuncio de Meta por el que llegó el contacto: «Vino del anuncio: titular · fecha». */
export function AdOrigin({
  contactId,
  className,
}: {
  contactId: string;
  className?: string;
}) {
  const t = useTranslations('Conversions.adOrigin');
  const format = useFormatter();
  const [found, setFound] = useState<{ contactId: string; row: Origin } | null>(
    null
  );

  useEffect(() => {
    let current = true;
    void createClient()
      .from('attribution_events')
      .select('id, headline, occurred_at')
      .eq('contact_id', contactId)
      .eq('source', 'meta_ads')
      .order('occurred_at', { ascending: false })
      .limit(1)
      .then(
        ({ data, error }) => {
          if (current)
            setFound(
              error || !data?.length
                ? null
                : { contactId, row: data[0] as Origin }
            );
        },
        () => {
          if (current) setFound(null);
        }
      );
    return () => {
      current = false;
    };
  }, [contactId]);

  const row = found?.contactId === contactId ? found.row : null;
  if (!row) return null;
  const date = format.dateTime(new Date(row.occurred_at), {
    dateStyle: 'medium',
  });
  return (
    <p
      className={cn(
        'text-muted-foreground flex items-start gap-2 text-xs',
        className
      )}
    >
      <Megaphone className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 wrap-anywhere">
        {row.headline
          ? t('withHeadline', { headline: row.headline, date })
          : t('withoutHeadline', { date })}
      </span>
    </p>
  );
}
