'use client';

import { useCallback, useEffect, useState } from 'react';

import { createClient } from '@/lib/supabase/client';
import { DEFAULT_QUOTE_SETTINGS, type QuoteSettings } from '@/lib/quotes/types';

/**
 * Los ajustes de cotización de la empresa, leídos con la sesión de quien mira
 * (RLS). Sin fila valen los valores por defecto.
 */
export function useQuoteSettings(options: { enabled?: boolean } = {}): {
  settings: QuoteSettings;
  loading: boolean;
  failed: boolean;
  reload: () => void;
} {
  const { enabled = true } = options;
  const [settings, setSettings] = useState<QuoteSettings>(
    DEFAULT_QUOTE_SETTINGS
  );
  const [loading, setLoading] = useState(enabled);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await createClient()
          .from('quote_settings')
          .select('*')
          .maybeSingle();
        if (error) throw error;
        if (cancelled) return;
        setSettings(
          data
            ? {
                ...DEFAULT_QUOTE_SETTINGS,
                ...(data as unknown as Partial<QuoteSettings>),
              }
            : DEFAULT_QUOTE_SETTINGS
        );
        setFailed(false);
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, version]);

  const reload = useCallback(() => {
    setLoading(true);
    setVersion((v) => v + 1);
  }, []);

  return { settings, loading, failed, reload };
}
