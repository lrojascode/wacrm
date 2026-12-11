import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runAiSummaryJobs } from './summary'

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  generate: vi.fn(),
  attachment: vi.fn(),
  logUsage: vi.fn(),
}))

vi.mock('./config', () => ({ loadAiConfig: mocks.config }))
vi.mock('./generate', () => ({ generateReply: mocks.generate }))
vi.mock('./attachments', () => ({ resolveAiAttachment: mocks.attachment }))
vi.mock('./usage', () => ({ logAiUsage: mocks.logUsage }))

const job = { conversation_id: 'conversation', request_version: 3, lease_token: 'lease', attempts: 1 }
const pdf = { type: 'document', mediaType: 'application/pdf', base64: 'PDF', filename: 'quote.pdf' }
const image = { type: 'image', mediaType: 'image/png', base64: 'PNG' }

function message(id: number, content_text: string, fields: Record<string, unknown> = {}) {
  return {
    id: String(id).padStart(3, '0'),
    sender_type: 'customer',
    content_type: 'text',
    content_text,
    media_url: null,
    template_name: null,
    interactive_payload: null,
    created_at: '2026-10-14T12:00:00Z',
    ...fields,
  }
}

function database(options: {
  pages?: ReturnType<typeof message>[][]
  note?: { source_version: number; source_fingerprint: string }
  revisions?: number[]
} = {}) {
  let revisionIndex = 0
  let pageIndex = 0
  const revisions = options.revisions ?? [2]
  const finish = vi.fn()
  const retry = vi.fn()
  const cursors: string[] = []
  const rpc = vi.fn(async (name: string, fields: Record<string, unknown>) => {
    switch (name) {
      case 'claim_ai_summary_job':
        return { data: [job], error: null }
      case 'finish_ai_summary_job':
        finish(fields)
        return { data: true, error: null }
      case 'retry_ai_summary_job':
        retry(fields)
        return { data: null, error: null }
      default:
        return { data: true, error: null }
    }
  })
  const db = {
    from(table: string) {
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        limit: () => query,
        gt: (_field: string, value: string) => {
          cursors.push(value)
          return query
        },
        async maybeSingle() {
          if (table === 'conversations') return { data: { account_id: 'account' }, error: null }
          if (table === 'ai_conversation_summaries') return { data: options.note ?? null, error: null }
          const version = revisions[Math.min(revisionIndex++, revisions.length - 1)]
          return { data: { version }, error: null }
        },
        then(resolve: (value: unknown) => unknown) {
          return Promise.resolve(resolve({ data: options.pages?.[pageIndex++] ?? [], error: null }))
        },
      }
      return query
    },
    rpc,
  } as unknown as SupabaseClient
  return { db, finish, retry, cursors }
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.config.mockResolvedValue({
    provider: 'openai',
    model: 'example-model',
    summaryOnClose: true,
    summaryDailyEnabled: true,
    summaryReadImages: true,
    summaryReadPdfs: true,
    replyReadPdfs: false,
  })
  mocks.generate.mockResolvedValue({ text: 'Conversation note', usage: { totalTokens: 2 } })
  mocks.attachment.mockImplementation(async (_db, _account, row) => {
    if (row.content_type === 'image') return image
    return row.media_url ? pdf : null
  })
})

describe('conversation summary worker', () => {
  it('reads all history pages, uses notes-only PDF settings, and keeps unreadable attachment names', async () => {
    const first = Array.from({ length: 250 }, (_, index) => message(index, index ? 'Middle' : 'Agreed to 50 units'))
    const { db, finish, cursors } = database({
      pages: [first, [
        message(250, 'quote.pdf', { content_type: 'document', media_url: 'trusted:pdf' }),
        message(251, 'alternate.pdf', { content_type: 'document' }),
        message(252, 'Product photo', { content_type: 'image', media_url: 'trusted:image' }),
        message(253, 'Prepare shipment'),
      ]],
    })

    expect(await runAiSummaryJobs(db)).toEqual({ claimed: 1, generated: 1, skipped: 0, retried: 0 })
    expect(cursors).toEqual(['249'])
    const content = mocks.generate.mock.calls.flatMap(([call]) => call.messages.map((m: {content: unknown}) => m.content))
    const serialized = JSON.stringify(content)
    expect(serialized).toContain('Agreed to 50 units')
    expect(serialized).toContain('Prepare shipment')
    expect(serialized).toContain('quote.pdf')
    expect(serialized).toContain('PNG')
    expect(finish).toHaveBeenCalledWith({
      target_conversation_id: 'conversation',
      claimed_request_version: 3,
      token: 'lease',
      summarized_version: 2,
      fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
      summary_text: 'Conversation note',
      skipped_attachments: ['alternate.pdf'],
    })
    expect(mocks.logUsage).toHaveBeenCalledWith(db, expect.objectContaining({ mode: 'summary' }))
  })

  it('skips a claimed job with an up-to-date note without contacting the provider', async () => {
    const { db, finish } = database({ note: { source_version: 2, source_fingerprint: 'existing' } })
    expect((await runAiSummaryJobs(db)).skipped).toBe(1)
    expect(mocks.generate).not.toHaveBeenCalled()
    expect(mocks.config).not.toHaveBeenCalled()
    expect(finish).toHaveBeenCalledWith({
      target_conversation_id: 'conversation',
      claimed_request_version: 3,
      token: 'lease',
    })
  })

  it('requeues a changing snapshot before model generation', async () => {
    const { db, finish, retry } = database({ revisions: [2, 3], pages: [[message(0, 'Original')]] })
    expect((await runAiSummaryJobs(db)).retried).toBe(1)
    expect(mocks.generate).not.toHaveBeenCalled()
    expect(finish).not.toHaveBeenCalled()
    expect(retry).toHaveBeenCalledWith({
      target_conversation_id: 'conversation',
      token: 'lease',
      retry_after_seconds: 2,
    })
  })

  it('splits very long messages without omitting either end', async () => {
    const { db } = database({ pages: [[message(0, 'First agreement ' + 'x'.repeat(40_000) + ' Final correction')]] })
    expect((await runAiSummaryJobs(db)).generated).toBe(1)
    const inputs = mocks.generate.mock.calls.map(([call]) => call.messages[0].content as string)
    expect(inputs[0]).toContain('First agreement')
    expect(inputs[2]).toContain('Final correction')
    expect(inputs).toHaveLength(4)
    expect(inputs.slice(0, 3).every((input) => input.length <= 20_000)).toBe(true)
    const prompts = mocks.generate.mock.calls.map(([call]) => call.systemPrompt as string)
    expect(prompts.slice(0, 3).every((prompt) => prompt.includes('for a later merge'))).toBe(true)
    expect(prompts[3]).toContain('one fact or next action per bullet')
    expect(prompts[3]).toContain('details from a file only when it clearly relates')
  })

  it('respects disabled summary attachments independently from replies', async () => {
    mocks.config.mockResolvedValue({
      summaryDailyEnabled: true,
      replyReadPdfs: true,
      summaryReadImages: false,
      summaryReadPdfs: false,
    })
    const { db, finish } = database({
      pages: [[message(0, 'photo caption', { content_type: 'image', media_url: 'trusted:image' }),
        message(1, 'quote.pdf', { content_type: 'document', media_url: 'trusted:pdf' })]],
    })
    expect((await runAiSummaryJobs(db)).generated).toBe(1)
    expect(mocks.attachment).not.toHaveBeenCalled()
    expect(mocks.generate).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('one fact or next action per bullet'),
    }))
    expect(finish).toHaveBeenCalledWith(expect.objectContaining({ skipped_attachments: [] }))
  })

  it('leaves an existing note alone when the provider fails', async () => {
    const { db, finish, retry } = database({
      note: { source_version: 1, source_fingerprint: 'older' },
      pages: [[message(0, 'New message')]],
    })
    mocks.generate.mockRejectedValue(new Error('Provider unavailable'))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect((await runAiSummaryJobs(db)).retried).toBe(1)
    } finally {
      logged.mockRestore()
    }
    expect(finish).not.toHaveBeenCalled()
    expect(retry).toHaveBeenCalled()
  })
})
