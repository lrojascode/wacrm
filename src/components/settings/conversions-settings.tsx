'use client';

import { useTranslations } from 'next-intl';

import { MetaConversionsCard } from './meta-conversions-card';
import { SettingsPanelHead } from './settings-panel-head';

/** Ajustes → Ventas a anuncios: avisar a la plataforma de anuncios de cada venta ganada. */
export function ConversionsSettings() {
  const t = useTranslations('Conversions.settings');
  return (
    <section className="animate-in fade-in-50 max-w-3xl space-y-6 duration-200">
      <SettingsPanelHead title={t('title')} description={t('description')} />
      <MetaConversionsCard />
    </section>
  );
}
