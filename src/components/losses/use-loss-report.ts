'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRememberedState } from '@/hooks/use-remembered-state';
import type { LossReport } from '@/lib/reports/loss-math';

export type LossLoad =
  | { status: 'loading'; report: LossReport | null }
  | { status: 'ready'; report: LossReport }
  | { status: 'failed'; code: 'timeout' | 'not_found' | 'unknown' };

type Failure = Extract<LossLoad, { status: 'failed' }>['code'];
type Memory = { search: string; report: LossReport } | null;

/** `search`: la consulta ya canónica, sin interrogación. */
export function useLossReport(
  search: string
): LossLoad & { reload: () => void } {
  const [remembered, setRemembered] = useRememberedState<Memory>(
    'losses.report',
    null
  );
  const [outcome, setOutcome] = useState<{
    search: string;
    failed: Failure | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const counter = useRef(0);

  useEffect(() => {
    const id = ++counter.current;
    const controller = new AbortController();
    const current = () => id === counter.current && !controller.signal.aborted;
    void (async () => {
      try {
        const response = await fetch(`/api/reports/losses?${search}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!current()) return;
        if (response.ok) {
          const report = (await response.json()) as LossReport;
          if (!current()) return;
          setRemembered({ search, report });
          setOutcome({ search, failed: null });
        } else {
          setOutcome({
            search,
            failed:
              response.status === 504
                ? 'timeout'
                : response.status === 404
                  ? 'not_found'
                  : 'unknown',
          });
        }
      } catch {
        if (current()) setOutcome({ search, failed: 'unknown' });
      }
    })();
    return () => controller.abort();
  }, [search, attempt, setRemembered]);

  const reload = useCallback(() => {
    setOutcome(null);
    setAttempt((n) => n + 1);
  }, []);

  const mine = remembered?.search === search ? remembered.report : null;
  const answered = outcome?.search === search ? outcome : null;
  if (answered?.failed)
    return { status: 'failed', code: answered.failed, reload };
  if (answered && mine) return { status: 'ready', report: mine, reload };
  return { status: 'loading', report: mine, reload };
}
