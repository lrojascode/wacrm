'use client';

import { useCallback, useEffect, useState } from 'react';

import { createClient } from '@/lib/supabase/client';

/**
 * El nombre de asesor que quien mira dejó guardado en su empresa (RLS: solo
 * el suyo). null si no guardó ninguno: entonces vale el de su perfil.
 */
export function useSellerName(options: { enabled?: boolean } = {}): {
  saved: string | null;
  loading: boolean;
  reload: () => void;
} {
  const { enabled = true } = options;
  const [saved, setSaved] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      try {
        const { data } = await createClient()
          .from('quote_sellers')
          .select('name')
          .maybeSingle();
        const name = (data as { name?: unknown } | null)?.name;
        if (!cancelled) setSaved(typeof name === 'string' ? name : null);
      } catch {
        // Sin el guardado vale el del perfil.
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

  return { saved, loading, reload };
}
