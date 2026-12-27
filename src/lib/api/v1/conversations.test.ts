import { describe, it, expect, vi } from 'vitest';
import type { Conversation, Message } from '@/types';
import { serializeConversation, serializeMessage } from './conversations';

describe('serializeConversation', () => {
  it('projects public fields + nested contact/tags and drops internals', () => {
    const conv = {
      id: 'conv1',
      user_id: 'internal-user',
      account_id: 'internal-acct',
      contact_id: 'c1',
      status: 'open',
      last_message_text: 'hi',
      last_message_at: '2026-01-01T00:00:00Z',
      unread_count: 2,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      contact: {
        id: 'c1',
        phone: '+1',
        name: 'Jane',
        tags: [{ id: 't1', name: 'vip', color: '#fff' }],
      },
    } as unknown as Conversation;

    const out = serializeConversation(conv);
    expect(out).not.toHaveProperty('user_id');
    expect(out).not.toHaveProperty('account_id');
    expect(out.contact?.tags).toEqual([
      { id: 't1', name: 'vip', color: '#fff' },
    ]);
    expect(out.unread_count).toBe(2);
  });
});

const ORIGIN = 'https://app.test';

describe('serializeMessage', () => {
  it('maps message_id → whatsapp_message_id and derives direction', () => {
    const inbound = {
      id: 'm1',
      conversation_id: 'conv1',
      sender_type: 'customer',
      content_type: 'text',
      content_text: 'hello',
      message_id: 'wamid.123',
      status: 'delivered',
      created_at: '2026-01-01T00:00:00Z',
    } as unknown as Message;
    const outMsg = serializeMessage(inbound, ORIGIN);
    expect(outMsg.direction).toBe('inbound');
    expect(outMsg.whatsapp_message_id).toBe('wamid.123');
    expect(outMsg).not.toHaveProperty('message_id');

    const agent = { ...inbound, sender_type: 'agent' } as unknown as Message;
    expect(serializeMessage(agent, ORIGIN).direction).toBe('outbound');
  });

  it('gives an own file as an absolute address of the public API', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://files.test');
    const url = (media_url: string) =>
      serializeMessage({ media_url } as Message, ORIGIN).media_url;
    expect(
      url(
        'https://files.test/storage/v1/object/public/chat-media/account-a/1%20a.pdf'
      )
    ).toBe(`${ORIGIN}/api/v1/media/chat-media/account-a/1%20a.pdf`);
    for (const other of [
      '/api/whatsapp/media/1200',
      'https://example.com/file.pdf',
    ])
      expect(url(other)).toBe(other);
    vi.unstubAllEnvs();
  });
});
