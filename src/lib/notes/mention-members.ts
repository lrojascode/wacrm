'use client';

import { useSyncExternalStore } from 'react';

export interface MentionMember {
  user_id: string;
  full_name: string;
  avatar_url: string | null;
  /** Puede ver el chat: se le puede mencionar. */
  mentionable: boolean;
}

export interface MentionMembersState {
  /** `usuario:empresa` de quien es la lista. */
  key: string | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  items: MentionMember[];
}

const STALE_MS = 60_000;
const IDLE: MentionMembersState = { key: null, status: 'idle', items: [] };

let state = IDLE;
let loadedAt = 0;
let inFlight: { key: string; run: Promise<void> } | null = null;
const listeners = new Set<() => void>();

function set(next: MentionMembersState) {
  state = next;
  for (const listener of [...listeners]) listener();
}

/** Pide la lista si no está o tiene más de un minuto. Las llamadas a la vez comparten petición. */
export function loadMentionMembers(key: string): Promise<void> {
  if (
    state.key === key &&
    state.status === 'ready' &&
    Date.now() - loadedAt < STALE_MS
  )
    return Promise.resolve();
  if (inFlight?.key === key) return inFlight.run;
  // Con una lista ya leída de la misma persona, se sigue viendo mientras se renueva.
  if (state.key !== key || state.status !== 'ready')
    set({ key, status: 'loading', items: [] });
  const run = fetch('/api/mentions/members', { cache: 'no-store' })
    .then(async (response) => {
      if (!response.ok) throw new Error(String(response.status));
      const data = (await response.json()) as { members?: MentionMember[] };
      if (state.key !== key) return;
      loadedAt = Date.now();
      set({
        key,
        status: 'ready',
        items: Array.isArray(data.members) ? data.members : [],
      });
    })
    .catch(() => {
      if (state.key === key && state.status !== 'ready')
        set({ key, status: 'error', items: [] });
    })
    .finally(() => {
      if (inFlight?.run === run) inFlight = null;
    });
  inFlight = { key, run };
  return run;
}

/** Para las pruebas y para cuando cambia quien usa la pestaña. */
export function resetMentionMembers() {
  loadedAt = 0;
  inFlight = null;
  set(IDLE);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const read = () => state;

export const useMentionMembers = (): MentionMembersState =>
  useSyncExternalStore(subscribe, read, read);
