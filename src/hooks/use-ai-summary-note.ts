'use client'

import { useEffect, useId, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'

export interface AiSummaryNote {
  note_text: string
  unreadable_attachments: string[]
  updated_at: string
}

export function useAiSummaryNote(
  contactId: string | null | undefined,
  conversationId?: string | null,
) {
  const channelId = useId()
  const key = contactId ? `${contactId}:${conversationId ?? ''}` : null
  const [loaded, setLoaded] = useState<{ key: string; note: AiSummaryNote | null }>()

  useEffect(() => {
    if (!key || !contactId) return
    const requestKey = key
    const targetContactId = contactId
    const db = createClient()
    const controller = new AbortController()
    let channel: RealtimeChannel | undefined
    let version = 0

    async function watch() {
      let target = conversationId
      if (!target) {
        const { data, error } = await db.from('conversations').select('id')
          .eq('contact_id', targetContactId).abortSignal(controller.signal).maybeSingle()
        if (error) throw error
        target = data?.id
      }
      if (controller.signal.aborted) return
      if (!target) {
        setLoaded({ key: requestKey, note: null })
        return
      }
      const id = target

      const refresh = async () => {
        const requestVersion = ++version
        const { data, error } = await db.from('ai_conversation_summaries')
          .select('note_text,unreadable_attachments,updated_at')
          .eq('conversation_id', id).abortSignal(controller.signal).maybeSingle()
        if (controller.signal.aborted || requestVersion !== version) return
        if (error) throw error
        setLoaded({ key: requestKey, note: data as AiSummaryNote | null })
      }
      const handleError = () => {
        if (!controller.signal.aborted) {
          setLoaded((previous) => previous?.key === requestKey ? previous : { key: requestKey, note: null })
        }
      }
      channel = db.channel(`ai-summary:${id}:${channelId}`)
        .on('postgres_changes', {
          event: '*', schema: 'public', table: 'ai_conversation_summaries',
          filter: `conversation_id=eq.${id}`,
        }, () => void refresh().catch(handleError))
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') void refresh().catch(handleError)
        })
      await refresh()
    }

    void watch().catch(() => {
      if (!controller.signal.aborted) {
        setLoaded({ key: requestKey, note: null })
      }
    })
    return () => {
      controller.abort()
      if (channel) void db.removeChannel(channel)
    }
  }, [channelId, contactId, conversationId, key])

  return {
    note: loaded?.key === key ? loaded?.note ?? null : null,
    loading: !!key && loaded?.key !== key,
  }
}
