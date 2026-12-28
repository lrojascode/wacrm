// What happens when the space for the files customers send runs out, and why
// one of them can no longer be opened. Safe to import in the browser.

export const WHEN_FULL = [
  'release_exported',
  'release_oldest',
  'stop',
] as const;
export type WhenFull = (typeof WHEN_FULL)[number];

export type MediaState = 'released' | 'not_saved';

/** Why a file failed to load, when this application knows. */
export async function mediaState(url: string): Promise<MediaState | null> {
  if (!url.startsWith('/api/whatsapp/media/')) return null;
  const response = await fetch(url, { method: 'HEAD' }).catch(() => null);
  const state = response?.headers.get('X-Media-State');
  return state === 'released' || state === 'not_saved' ? state : null;
}
