'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';

import { ConversionLog } from './conversion-log';
import { MetaConversionsCard } from './meta-conversions-card';
import { SettingsPanelHead } from './settings-panel-head';

/** Ajustes → Ventas a anuncios: avisar a la plataforma de anuncios de cada venta ganada. */
export function ConversionsSettings() {
  const t = useTranslations('Conversions.settings');
  // Al reintentar se vuelve a leer el registro y la tarjeta (cuenta lo que falló).
  const [version, setVersion] = useState(0);
  return (
    <section className="animate-in fade-in-50 max-w-3xl space-y-6 duration-200">
      <SettingsPanelHead title={t('title')} description={t('description')} />
      <MetaConversionsCard key={`card-${version}`} />
      <ConversionLog
        key={`log-${version}`}
        onRetried={() => setVersion((n) => n + 1)}
      />
    </section>
  );
}
