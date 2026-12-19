'use client';

import { useSyncExternalStore } from 'react';
import type { QuickReply } from '@/types';

export type QuickRepliesStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface QuickRepliesState {
  /** Empresa de la que es la lista. */
  key: string | null;
  items: QuickReply[];
  status: QuickRepliesStatus;
  fetchedAt: number;
}

const STALE_MS = 60_000;
const EMPTY: QuickRepliesState = {
  key: null,
  items: [],
  status: 'idle',
  fetchedAt: 0,
};

let state: QuickRepliesState = EMPTY;
let inFlight: Promise<void> | null = null;
let generation = 0;
const listeners = new Set<() => void>();

function emit(next: QuickRepliesState) {
  state = next;
  for (const listener of listeners) listener();
}

/**
 * Pide la lista si no está, si es de otra empresa o si tiene más de un minuto.
 * Lo que ya había se sigue mostrando mientras llega lo nuevo. Nunca lanza.
 */
export function loadQuickReplies(
  key: string,
  options: { force?: boolean } = {}
): Promise<void> {
  if (state.key !== key) {
    inFlight = null;
    generation++;
    emit({ ...EMPTY, key });
  }
  const fresh =
    state.status === 'ready' &&
    state.fetchedAt > 0 &&
    Date.now() - state.fetchedAt < STALE_MS;
  if (fresh && !options.force) return Promise.resolve();
  if (inFlight) return inFlight;
  if (state.status !== 'ready') emit({ ...state, status: 'loading' });
  const current = ++generation;
  const run = Promise.resolve().then(async () => {
    try {
      const response = await fetch('/api/quick-replies', { cache: 'no-store' });
      const data = (await response.json().catch(() => null)) as {
        quick_replies?: unknown;
      } | null;
      if (generation !== current) return;
      if (!response.ok || !Array.isArray(data?.quick_replies))
        throw new Error('unexpected');
      emit({
        key,
        items: data.quick_replies as QuickReply[],
        status: 'ready',
        fetchedAt: Date.now(),
      });
    } catch {
      if (generation !== current) return;
      // Con una lista anterior a la vista, un fallo al refrescar no la quita.
      emit({
        ...state,
        status: state.items.length || state.fetchedAt > 0 ? 'ready' : 'error',
      });
    } finally {
      if (generation === current) inFlight = null;
    }
  });
  inFlight = run;
  return run;
}

/** Tras crear, editar o borrar: la próxima apertura del menú vuelve a pedirla. */
export function invalidateQuickReplies(): void {
  if (state.key === null) return;
  generation++;
  inFlight = null;
  emit({
    ...state,
    status: state.items.length ? 'ready' : 'idle',
    fetchedAt: 0,
  });
}

export function useQuickReplies(): QuickRepliesState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => EMPTY
  );
}

/** Solo para pruebas. */
export function resetQuickRepliesStore(): void {
  generation++;
  emit(EMPTY);
  inFlight = null;
}
