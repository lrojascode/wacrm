'use client';

import { useEffect, useState } from 'react';

import type { DealConversion } from './conversion-text';

/** Envíos a anuncios de un negocio. Lista vacía si no hay, si falla o si no toca pedirlos. */
export function useDealConversions(
  dealId: string | undefined,
  enabled: boolean
): DealConversion[] {
  // Se guarda de qué negocio son: al cambiar de negocio no se enseñan los del anterior.
  const [loaded, setLoaded] = useState<{
    dealId: string;
    events: DealConversion[];
  } | null>(null);

  useEffect(() => {
    if (!dealId || !enabled) return;
    let cancelled = false;
    fetch(`/api/deals/${dealId}/conversions`, { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return [];
        const data = await response.json();
        return Array.isArray(data?.events)
          ? (data.events as DealConversion[])
          : [];
      })
      .catch(() => [] as DealConversion[])
      .then((events) => {
        if (!cancelled) setLoaded({ dealId, events });
      });
    return () => {
      cancelled = true;
    };
  }, [dealId, enabled]);

  return enabled && dealId && loaded?.dealId === dealId ? loaded.events : [];
}
