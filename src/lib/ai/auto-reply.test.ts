import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { AiConfig } from './types'
import { DEFAULT_AI_ACCOUNT_SETTINGS } from './settings'

// Shared, hoisted mock state so the module mocks can close over it.
const h = vi.hoisted(() => ({
  loadAiConfig: vi.fn(),
  buildConversationContext: vi.fn(),
  retrieveKnowledge: vi.fn(),
  generateReply: vi.fn(),
  engineSendText: vi.fn(),
  state: {
    conv: null as Record<string, unknown> | null,
    autoResponders: [] as { id: string }[],
    claim: true as boolean,
    updatePayload: null as Record<string, unknown> | null,
    rpcCalls: [] as { name: string; args: unknown }[],
  },
}))

vi.mock('./config', () => ({ loadAiConfig: h.loadAiConfig }))
vi.mock('./context', () => ({ buildConversationContext: h.buildConversationContext }))
vi.mock('./knowledge', () => ({ retrieveKnowledge: h.retrieveKnowledge }))
vi.mock('./generate', () => ({ generateReply: h.generateReply }))
vi.mock('@/lib/flows/meta-send', () => ({ engineSendText: h.engineSendText }))
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'automations') {
        // .select().eq().eq().in().limit() → active auto-responders
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: () => chain,
          limit: () =>
            Promise.resolve({ data: h.state.autoResponders, error: null }),
        }
        return chain
      }
      // conversations
      const lookup = {
        eq: () => lookup,
        maybeSingle: () => Promise.resolve({ data: h.state.conv, error: null }),
      }
      return {
        select: () => lookup,
        update: (payload: Record<string, unknown>) => {
          h.state.updatePayload = payload
          return { eq: () => Promise.resolve({ error: null }) }
        },
      }
    },
    rpc: (name: string, args: unknown) => {
      h.state.rpcCalls.push({ name, args })
      return Promise.resolve({ data: h.state.claim, error: null })
    },
  }),
}))

import { dispatchInboundToAiReply } from './auto-reply'

const ARGS = {
  accountId: 'acct-1',
  conversationId: 'conv-1',
  contactId: 'contact-1',
  configOwnerUserId: 'user-1',
}

function aiConfig(overrides: Partial<AiConfig> = {}): AiConfig {
  return {
    ...DEFAULT_AI_ACCOUNT_SETTINGS,
    provider: 'openai',
    model: 'gpt-test',
    apiKey: 'sk-test',
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: true,
    handoffAgentId: null,
    embeddingsApiKey: null,
    ...overrides,
  }
}

beforeEach(() => {
  h.state.conv = {
    assigned_agent_id: null,
    ai_autoreply_disabled: false,
    ai_reply_count: 0,
  }
  h.state.autoResponders = []
  h.state.claim = true
  h.state.updatePayload = null
  h.state.rpcCalls = []
  h.loadAiConfig.mockResolvedValue(aiConfig())
  h.buildConversationContext.mockResolvedValue([{ role: 'user', content: 'hi' }])
  h.retrieveKnowledge.mockResolvedValue([])
  h.generateReply.mockResolvedValue({ text: 'Hello!', handoff: false })
  h.engineSendText.mockResolvedValue({ whatsapp_message_id: 'm1' })
})

describe('dispatchInboundToAiReply — eligibility gates', () => {
  it('uses the configured context and attachment settings for a captionless image', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ contextMessages: 50, replyReadPdfs: true }))
    h.buildConversationContext.mockResolvedValue([{ role: 'user', content: [
      { type: 'image', mediaType: 'image/jpeg', base64: 'aW1n' },
    ] }])

    await dispatchInboundToAiReply({ ...ARGS, inboundMedia: { type: 'image', hasCaption: false } })

    expect(h.buildConversationContext).toHaveBeenCalledWith(expect.anything(), 'conv-1', 50, {
      accountId: 'acct-1', readImages: true, readPdfs: true,
    })
    expect(h.generateReply.mock.calls[0][0].systemPrompt).toContain('ask one specific clarifying question')
    expect(h.engineSendText).toHaveBeenCalledOnce()
  })

  it('does not answer a captionless attachment when its type is disabled', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ replyReadImages: false }))
    await dispatchInboundToAiReply({ ...ARGS, inboundMedia: { type: 'image', hasCaption: false } })
    await dispatchInboundToAiReply({ ...ARGS, inboundMedia: { type: 'document', hasCaption: false } })
    expect(h.buildConversationContext).not.toHaveBeenCalled()
    expect(h.generateReply).not.toHaveBeenCalled()
  })

  it('claims a slot and sends on the happy path', async () => {
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.rpcCalls).toEqual([
      {
        name: 'claim_ai_reply_slot',
        args: { conversation_id: 'conv-1', max_replies: 3 },
      },
    ])
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-1', text: 'Hello!' }),
    )
  })

  it('grounds the reply in retrieved knowledge', async () => {
    h.retrieveKnowledge.mockResolvedValue(['Returns accepted within 30 days.'])
    await dispatchInboundToAiReply(ARGS)
    expect(h.retrieveKnowledge).toHaveBeenCalled()
    const systemPrompt = h.generateReply.mock.calls[0][0].systemPrompt as string
    expect(systemPrompt).toContain('Returns accepted within 30 days.')
  })

  it('stands down when an active message-level automation exists', async () => {
    h.state.autoResponders = [{ id: 'auto-1' }]
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('does not send when the atomic slot claim loses the race', async () => {
    h.state.claim = false
    await dispatchInboundToAiReply(ARGS)
    // It still attempts the claim, but the send is skipped.
    expect(h.state.rpcCalls).toHaveLength(1)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when AI is off / not configured', async () => {
    h.loadAiConfig.mockResolvedValue(null)
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when auto-reply is disabled for the account', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ autoReplyEnabled: false }))
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when a human agent is assigned', async () => {
    h.state.conv = {
      assigned_agent_id: 'agent-9',
      ai_autoreply_disabled: false,
      ai_reply_count: 0,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when auto-reply was disabled on this conversation', async () => {
    h.state.conv = {
      assigned_agent_id: null,
      ai_autoreply_disabled: true,
      ai_reply_count: 0,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when the per-conversation cap is reached', async () => {
    h.state.conv = {
      assigned_agent_id: null,
      ai_autoreply_disabled: false,
      ai_reply_count: 3,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it.each([
    { aiReplyCount: 49, sends: true },
    { aiReplyCount: 50, sends: false },
  ])('honors a 50-reply cap with $aiReplyCount replies already sent', async ({ aiReplyCount, sends }) => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ autoReplyMaxPerConversation: 50 }))
    h.state.conv = { ...h.state.conv, ai_reply_count: aiReplyCount }
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).toHaveBeenCalledTimes(sends ? 1 : 0)
    expect(h.state.rpcCalls).toEqual(sends ? [{
      name: 'claim_ai_reply_slot',
      args: { conversation_id: 'conv-1', max_replies: 50 },
    }] : [])
    expect(h.state.updatePayload).toBeNull()
  })

  it('skips when there is nothing to reply to', async () => {
    h.buildConversationContext.mockResolvedValue([])
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
  })
})

describe('dispatchInboundToAiReply — handoff', () => {
  it('reconsiders a handoff on a captioned photo when product availability is unknown', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ systemPrompt: 'Hand off if the product is not in the catalog.' }))
    const messages = [{ role: 'user', content: [
      { type: 'text', text: '¿Tienen este producto?' },
      { type: 'image', mediaType: 'image/jpeg', base64: 'aW1n' },
    ] }]
    h.buildConversationContext.mockResolvedValue(messages)
    h.retrieveKnowledge.mockResolvedValue(['El catálogo menciona otro producto.'])
    const confirmation = 'En la foto se lee AMAGLEN. Aún no tengo confirmada la disponibilidad.'
    h.generateReply.mockResolvedValueOnce({ text: '', handoff: true })
      .mockResolvedValueOnce({ text: confirmation, handoff: false })

    await dispatchInboundToAiReply({ ...ARGS, inboundMedia: { type: 'image', hasCaption: true } })

    expect(h.generateReply).toHaveBeenCalledTimes(2)
    expect(h.generateReply).toHaveBeenNthCalledWith(1, expect.objectContaining({
      messages, systemPrompt: expect.stringContaining('acknowledge a clearly visible product name'),
    }))
    expect(h.generateReply).toHaveBeenNthCalledWith(2, expect.objectContaining({
      messages, systemPrompt: expect.stringContaining('Reconsider the proposed handoff'),
    }))
    expect(h.state.updatePayload).toBeNull()
    expect(h.state.rpcCalls).toHaveLength(1)
    expect(h.engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: confirmation }))
  })

  it('asks for a clearer photo after recovering an erroneous handoff for unreadable media', async () => {
    h.buildConversationContext.mockResolvedValue([{
      role: 'user', content: '[Image attachment was unavailable to read]',
    }])
    const clarification = '¿Puedes reenviar la foto o indicar el código del producto?'
    h.generateReply.mockResolvedValueOnce({ text: '', handoff: true })
      .mockResolvedValueOnce({ text: clarification, handoff: false })

    await dispatchInboundToAiReply({ ...ARGS, inboundMedia: { type: 'image', hasCaption: false } })

    expect(h.state.updatePayload).toBeNull()
    expect(h.engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: clarification }))
  })

  it('preserves a confirmed request for a human even when a photo is attached', async () => {
    h.buildConversationContext.mockResolvedValue([{ role: 'user', content: [
      { type: 'text', text: 'Quiero hablar con una persona' },
      { type: 'image', mediaType: 'image/jpeg', base64: 'aW1n' },
    ] }])
    h.generateReply.mockResolvedValue({ text: '', handoff: true })

    await dispatchInboundToAiReply({ ...ARGS, inboundMedia: { type: 'image', hasCaption: true } })

    expect(h.generateReply).toHaveBeenCalledTimes(2)
    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('disables auto-reply, writes a summary, and does not send on handoff', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ autoReplyMaxPerConversation: 50 }))
    h.state.conv = { ...h.state.conv, ai_reply_count: 2 }
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.state.rpcCalls).toHaveLength(0)
    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
    expect(h.state.updatePayload?.ai_handoff_summary).toContain(
      'AI agent handed off',
    )
    // No handoff target configured → conversation left unassigned.
    expect(h.state.updatePayload).not.toHaveProperty('assigned_agent_id')
  })

  it('routes to the configured handoff agent on handoff', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ handoffAgentId: 'agent-7' }))
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.updatePayload).toMatchObject({
      ai_autoreply_disabled: true,
      assigned_agent_id: 'agent-7',
    })
  })
})
