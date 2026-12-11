import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { generateReply, parseGeneration } from './generate'
import { AiError, type AiConfig } from './types'
import { DEFAULT_AI_ACCOUNT_SETTINGS } from './settings'

function config(overrides: Partial<AiConfig> = {}): AiConfig {
  return {
    ...DEFAULT_AI_ACCOUNT_SETTINGS,
    provider: 'openai',
    model: 'gpt-test',
    apiKey: 'sk-test',
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: false,
    handoffAgentId: null,
    embeddingsApiKey: null,
    ...overrides,
  }
}

function okResponse(json: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => json,
  } as unknown as Response
}

function errResponse(status: number, json: unknown): Response {
  return {
    ok: false,
    status,
    json: async () => json,
  } as unknown as Response
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
})
afterEach(() => vi.unstubAllGlobals())

describe('parseGeneration', () => {
  it('returns text with no handoff', () => {
    expect(parseGeneration('Hello there')).toEqual({
      text: 'Hello there',
      handoff: false,
      usage: null,
    })
  })

  it('detects + strips the handoff sentinel', () => {
    expect(parseGeneration('[[HANDOFF]]')).toEqual({
      text: '',
      handoff: true,
      usage: null,
    })
    expect(parseGeneration('Let me get a human [[HANDOFF]]')).toEqual({
      text: 'Let me get a human',
      handoff: true,
      usage: null,
    })
  })

  it('passes usage straight through', () => {
    const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15 }
    expect(parseGeneration('Hi', usage)).toEqual({
      text: 'Hi',
      handoff: false,
      usage,
    })
  })
})

describe('generateReply — OpenAI', () => {
  it('keeps the caption and retries with a missing-image marker when the model rejects image bytes', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(errResponse(400, { error: { message: 'Image could not be read' } }))
      .mockResolvedValueOnce(okResponse({ choices: [{ message: { content: '¿Puedes reenviar la foto?' } }] }))
    vi.stubGlobal('fetch', fetchMock)

    const reply = await generateReply({
      config: config(),
      systemPrompt: 'sys',
      retryWithoutRejectedAttachments: true,
      messages: [{ role: 'user', content: [
        { type: 'text', text: '¿Tienen esto?' },
        { type: 'image', mediaType: 'image/png', base64: 'cG5n' },
      ] }],
    })

    expect(reply.text).toBe('¿Puedes reenviar la foto?')
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).messages[1]).toEqual({
      role: 'user', content: '¿Tienen esto?\n[Image attachment was unavailable to read]',
    })
  })

  it('serializes both image and PDF data in a valid user input for prior business media', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse({ choices: [{ message: { content: 'Ok' } }] }))
    vi.stubGlobal('fetch', fetchMock)
    await generateReply({
      config: config(),
      systemPrompt: 'sys',
      messages: [
        { role: 'assistant', content: [{ type: 'document', mediaType: 'application/pdf', filename: 'receipt.pdf', base64: 'cGRm' }] },
        { role: 'user', content: [{ type: 'image', mediaType: 'image/png', base64: 'cG5n' }] },
      ],
    })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).messages[1]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: '[Earlier message from the business]' },
        { type: 'file', file: { filename: 'receipt.pdf', file_data: 'data:application/pdf;base64,cGRm' } },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,cG5n' } },
      ],
    })
  })

  it('calls the chat completions endpoint and returns the reply', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        choices: [{ message: { content: 'Sure — happy to help!' } }],
        usage: { prompt_tokens: 42, completion_tokens: 8, total_tokens: 50 },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await generateReply({
      config: config({ provider: 'openai' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Hi' }],
    })

    expect(res).toEqual({
      text: 'Sure — happy to help!',
      handoff: false,
      usage: { promptTokens: 42, completionTokens: 8, totalTokens: 50 },
    })
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toContain('api.openai.com')
    expect(opts.headers.Authorization).toBe('Bearer sk-test')
  })

  it('maps a 401 to an invalid_key AiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        errResponse(401, { error: { message: 'Incorrect API key' } }),
      ),
    )

    await expect(
      generateReply({
        config: config(),
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toMatchObject({ code: 'invalid_key', status: 401 })
  })

  it('throws on an empty completion', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(okResponse({ choices: [{ message: { content: '' } }] })),
    )
    await expect(
      generateReply({
        config: config(),
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toBeInstanceOf(AiError)
  })
})

describe('generateReply — Anthropic', () => {
  it('serializes images and PDFs with Anthropic base64 source blocks', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse({ content: [{ type: 'text', text: 'Ok' }] }))
    vi.stubGlobal('fetch', fetchMock)
    await generateReply({
      config: config({ provider: 'anthropic' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: [
        { type: 'image', mediaType: 'image/jpeg', base64: 'anBn' },
        { type: 'document', mediaType: 'application/pdf', filename: 'receipt.pdf', base64: 'cGRm' },
      ] }],
    })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).messages[0]).toEqual({
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'anBn' } },
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'cGRm' }, title: 'receipt.pdf' },
      ],
    })
  })

  it('calls the messages endpoint with the version header and parses text blocks', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        content: [{ type: 'text', text: 'Hi there!' }],
        usage: { input_tokens: 30, output_tokens: 6 },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await generateReply({
      config: config({ provider: 'anthropic', apiKey: 'sk-ant-x' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Hello' }],
    })

    // Anthropic reports input/output only — total is summed by normalizeUsage.
    expect(res).toEqual({
      text: 'Hi there!',
      handoff: false,
      usage: { promptTokens: 30, completionTokens: 6, totalTokens: 36 },
    })
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toContain('api.anthropic.com')
    expect(opts.headers['x-api-key']).toBe('sk-ant-x')
    expect(opts.headers['anthropic-version']).toBeTruthy()
  })

  it('detects handoff in the model output', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        okResponse({ content: [{ type: 'text', text: '[[HANDOFF]]' }] }),
      ),
    )
    const res = await generateReply({
      config: config({ provider: 'anthropic' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'I want to speak to a person' }],
    })
    expect(res.handoff).toBe(true)
    expect(res.text).toBe('')
  })

  it('drops a leading assistant turn so the payload starts on the customer', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(okResponse({ content: [{ type: 'text', text: 'ok' }] }))
    vi.stubGlobal('fetch', fetchMock)

    await generateReply({
      config: config({ provider: 'anthropic' }),
      systemPrompt: 'sys',
      messages: [
        { role: 'assistant', content: 'Welcome!' },
        { role: 'user', content: 'Hi' },
      ],
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.messages[0].role).toBe('user')
    expect(body.messages).toHaveLength(1)
  })
})
