'use client';

import { useEffect, useState } from 'react';

import type { PhoneHealth } from '@/lib/whatsapp/phone-health';

/** Asks once when the screen opens; the server holds the cache. */
export function usePhoneHealth(enabled = true): {
  health: PhoneHealth | null;
  failed: boolean;
} {
  const [state, setState] = useState<{
    health: PhoneHealth | null;
    failed: boolean;
  }>({ health: null, failed: false });

  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    (async () => {
      try {
        const response = await fetch('/api/whatsapp/health', {
          signal: abort.signal,
        });
        if (!response.ok) throw new Error(String(response.status));
        const health = (await response.json()) as PhoneHealth;
        if (!abort.signal.aborted) setState({ health, failed: false });
      } catch {
        if (!abort.signal.aborted) setState({ health: null, failed: true });
      }
    })();
    return () => abort.abort();
  }, [enabled]);

  return state;
}
