'use client';

import { useCallback, useEffect, useState } from 'react';

import { createClient } from '@/lib/supabase/client';
import type { Product } from '@/lib/quotes/types';

const PAGE = 1000;

/**
 * El catálogo de la empresa, leído con la sesión de quien mira (RLS).
 * PostgREST corta en 1000 filas sin avisar, así que se pide de 1000 en 1000.
 */
export function useProducts(
  options: { includeArchived?: boolean; enabled?: boolean } = {}
): {
  products: Product[];
  loading: boolean;
  failed: boolean;
  reload: () => void;
} {
  const { includeArchived = false, enabled = true } = options;
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const all: Product[] = [];
      try {
        for (let from = 0; ; from += PAGE) {
          let query = supabase
            .from('products')
            .select('*')
            .order('sort_order')
            .order('name')
            .order('id')
            .range(from, from + PAGE - 1);
          if (!includeArchived) query = query.eq('is_active', true);
          const { data, error } = await query;
          if (error) throw error;
          all.push(...((data ?? []) as Product[]));
          if (!data || data.length < PAGE) break;
        }
        if (cancelled) return;
        setProducts(all);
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
  }, [enabled, includeArchived, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { products, loading, failed, reload };
}
