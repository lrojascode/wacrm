'use client'

import { Bot } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import type { AiSummaryNote } from '@/hooks/use-ai-summary-note'

export function AiSummaryNoteCard({ note }: { note: AiSummaryNote }) {
  const t = useTranslations('AiSummaryNote')
  const format = useFormatter()

  return (
    <article className="rounded-lg border border-border bg-muted/50 p-3 text-sm">
      <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs font-medium text-foreground">
        <Bot aria-hidden="true" className="size-3.5" />
        {t('title')}
        <span className="text-muted-foreground">{t('readOnly')}</span>
      </div>
      <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">{note.note_text}</p>
      {note.unreadable_attachments.length > 0 && (
        <div className="mt-2 text-xs text-muted-foreground">
          <p>{t('unreadable')}</p>
          <ul className="list-disc pl-4">
            {note.unreadable_attachments.map((attachment, index) => (
              <li className="wrap-anywhere" key={`${index}:${attachment}`}>{attachment}</li>
            ))}
          </ul>
        </div>
      )}
      <time dateTime={note.updated_at} className="mt-1.5 block text-xs text-muted-foreground">
        {format.dateTime(new Date(note.updated_at), { dateStyle: 'medium', timeStyle: 'short' })}
      </time>
    </article>
  )
}
