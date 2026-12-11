import { describe, it, expect, vi } from 'vitest'
import { latestUserMessage, replyKnowledgeQuery } from './query'
import { DEFAULT_AI_ACCOUNT_SETTINGS } from './settings'
import type { AiConfig, ChatMessage } from './types'

const generateReply = vi.hoisted(() => vi.fn())
vi.mock('./generate', () => ({ generateReply }))

describe('latestUserMessage', () => {
  it('returns the most recent user turn', () => {
    expect(
      latestUserMessage([
        { role: 'user', content: 'first' },
        { role: 'assistant', content: 'reply' },
        { role: 'user', content: 'latest' },
      ]),
    ).toBe('latest')
  })

  it('falls back to the last message when none are user', () => {
    expect(
      latestUserMessage([{ role: 'assistant', content: 'only assistant' }]),
    ).toBe('only assistant')
  })

  it('returns empty string for no messages', () => {
    expect(latestUserMessage([])).toBe('')
  })
})

describe('replyKnowledgeQuery', () => {
  it('grounds a customer reference in visual product cues from the previous turn', async () => {
    const config: AiConfig = {
      ...DEFAULT_AI_ACCOUNT_SETTINGS,
      provider: 'openai',
      model: 'model',
      apiKey: 'test-key',
      systemPrompt: null,
      isActive: true,
      autoReplyEnabled: true,
      handoffAgentId: null,
      embeddingsApiKey: null,
    }
    const messages: ChatMessage[] = [
      { role: 'user', content: [{ type: 'image', mediaType: 'image/png', base64: 'cG5n' }] },
      { role: 'user', content: '¿Hay stock de este modelo?' },
    ]
    const usage = { promptTokens: 25, completionTokens: 5, totalTokens: 30 }
    const logUsage = vi.fn()
    generateReply.mockResolvedValueOnce({ text: 'ACME S1 SKU-123', handoff: false, usage })

    const query = replyKnowledgeQuery(messages, config, logUsage)
    expect(typeof query).toBe('function')
    expect(generateReply).not.toHaveBeenCalled()
    if (typeof query !== 'function') throw new Error('Expected a visual search query')
    expect(await query()).toBe('¿Hay stock de este modelo? ACME S1 SKU-123')
    expect(generateReply).toHaveBeenCalledWith(expect.objectContaining({ messages: [messages[0]] }))
    expect(logUsage).toHaveBeenCalledWith(usage)
  })
})
