'use client';

import { useCallback, useEffect, useState } from 'react';

import { createClient } from '@/lib/supabase/client';
import type { Quote } from '@/lib/quotes/types';

/**
 * Las últimas cotizaciones de un contacto, leídas con la sesión de quien mira
 * (RLS). `reload` vuelve a pedirlas tras guardar, enviar o anular.
 */
export function useContactQuotes(
  contactId: string | undefined,
  enabled = true
): {
  quotes: Quote[];
  loading: boolean;
  failed: boolean;
  reload: () => void;
} {
  const active = enabled && Boolean(contactId);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [loading, setLoading] = useState(active);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!active || !contactId) return;
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await createClient()
          .from('quotes')
          .select('*')
          .eq('contact_id', contactId)
          .order('created_at', { ascending: false })
          .limit(20);
        if (error) throw error;
        if (cancelled) return;
        setQuotes((data ?? []) as Quote[]);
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
  }, [active, contactId, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { quotes, loading, failed, reload };
}
