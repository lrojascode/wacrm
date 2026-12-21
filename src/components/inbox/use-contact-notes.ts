"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { saveContactNote, type SaveNoteResult } from "@/lib/notes/save-note";
import type { ContactNote } from "@/types";

const NO_NOTES: ContactNote[] = [];

/**
 * Internal notes of one contact, oldest first. Without `contactId` there is
 * nothing to read. A new `version` reads them again.
 */
export function useContactNotes(
  contactId: string | undefined,
  version: string,
) {
  const [state, setState] = useState<{ contactId?: string; rows: ContactNote[] }>({ rows: [] });
  const notes = state.contactId === contactId ? state.rows : NO_NOTES;

  useEffect(() => {
    if (!contactId) return;
    let cancelled = false;
    createClient()
      .from("contact_notes")
      .select("*")
      .eq("contact_id", contactId)
      .order("created_at", { ascending: true })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) console.error("Failed to fetch contact notes:", error.message);
        else setState({ contactId, rows: (data as ContactNote[]) ?? [] });
      });
    return () => {
      cancelled = true;
    };
  }, [contactId, version]);

  /** Guarda la nota y dice qué pasó con las menciones. */
  const addNote = useCallback(
    async (text: string): Promise<SaveNoteResult> => {
      if (!contactId) return { ok: false, reason: "failed" };
      const result = await saveContactNote(contactId, text);
      if (result.ok)
        setState((current) => ({
          contactId,
          rows: [...(current.contactId === contactId ? current.rows : []), result.note],
        }));
      return result;
    },
    [contactId],
  );

  return { notes, addNote };
}
