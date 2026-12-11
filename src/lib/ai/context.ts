import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatMessage } from './types'
import { aiContextMessageLimit } from './defaults'
import { resolveAiAttachment } from './attachments'

interface DbMessage {
  sender_type: 'customer' | 'agent' | 'bot'
  content_type: 'text' | 'image' | 'document'
  content_text: string | null
  media_url: string | null
}

interface ReplyMediaOptions {
  accountId: string
  readImages: boolean
  readPdfs: boolean
}

// Prefer recent attachments and bound the time/size of one live reply.
// The summary pipeline reads all history in separate provider calls.
const MAX_REPLY_ATTACHMENT_READS = 6
const MAX_REPLY_ATTACHMENT_BASE64 = 24 * 1024 * 1024
const REPLY_MEDIA_TIMEOUT_MS = 10_000

/**
 * Build the latest conversation turns, oldest first. Only explicitly
 * enabled media is read. Captions can still be used as plain text.
 */
export async function buildConversationContext(
  db: SupabaseClient,
  conversationId: string,
  limit: number = aiContextMessageLimit(),
  media?: ReplyMediaOptions,
): Promise<ChatMessage[]> {
  const query = db
    .from('messages')
    .select('sender_type, content_type, content_text, media_url')
    .eq('conversation_id', conversationId)
  const { data, error } = await (media
    ? query.in('content_type', ['text', 'image', 'document'])
    : query.eq('content_type', 'text'))
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit)

  if (error) throw error

  const messages: ChatMessage[] = []
  const budget = AbortSignal.timeout(REPLY_MEDIA_TIMEOUT_MS)
  let reads = 0
  let base64Length = 0

  for (const row of (data ?? []) as DbMessage[]) {
    const role = row.sender_type === 'customer' ? 'user' : 'assistant'
    const caption = row.content_text?.trim() ?? ''
    const enabled = media && (
      (row.content_type === 'image' && media.readImages) ||
      (row.content_type === 'document' && media.readPdfs)
    )
    if (!enabled) {
      if (caption && (row.content_type !== 'document' || !looksLikeFilename(caption))) {
        messages.push({ role, content: caption })
      }
      continue
    }

    const type = row.content_type === 'image' ? 'image' : 'document'
    const canRead = row.media_url && reads < MAX_REPLY_ATTACHMENT_READS &&
      base64Length < MAX_REPLY_ATTACHMENT_BASE64 && !budget.aborted
    const part = canRead ? await resolveAiAttachment(db, media.accountId, row, budget) : null
    if (canRead) reads++

    if (part && base64Length + part.base64.length <= MAX_REPLY_ATTACHMENT_BASE64) {
      base64Length += part.base64.length
      messages.push({
        role,
        content: caption ? [{ type: 'text', text: caption }, part] : [part],
      })
    } else {
      messages.push({
        role,
        content: `[${type === 'image' ? 'Image' : 'Document'} attachment was unavailable to read]${caption ? `\n${caption}` : ''}`,
      })
    }
  }
  return messages.reverse()
}

function looksLikeFilename(text: string): boolean {
  return /^[^/\\\n]{1,120}\.(?:pdf|docx?|xlsx?|pptx?|rtf|txt|csv|zip)$/i.test(text)
}
