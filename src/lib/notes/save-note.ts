import type { ContactNote } from '@/types';

export type SaveNoteResult =
  | {
      ok: true;
      note: ContactNote;
      notified: string[];
      skipped: string[];
      mentionsFailed: boolean;
    }
  | { ok: false; reason: 'too_many_mentions' | 'failed' };

/** Guarda una nota interna por la ruta que avisa a los mencionados. */
export async function saveContactNote(
  contactId: string,
  text: string
): Promise<SaveNoteResult> {
  try {
    const response = await fetch(`/api/contacts/${contactId}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (response.status === 422)
      return { ok: false, reason: 'too_many_mentions' };
    if (!response.ok) return { ok: false, reason: 'failed' };
    const data = (await response.json()) as {
      note?: ContactNote;
      mentions?: { notified?: string[]; skipped?: string[]; failed?: boolean };
    };
    if (!data.note) return { ok: false, reason: 'failed' };
    return {
      ok: true,
      note: data.note,
      notified: data.mentions?.notified ?? [],
      skipped: data.mentions?.skipped ?? [],
      mentionsFailed: data.mentions?.failed === true,
    };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}
