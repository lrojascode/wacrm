import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
const send = vi.hoisted(() => vi.fn());
vi.mock('web-push', () => ({
  sendNotification: send,
  WebPushError: class extends Error {},
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ rpc }) }));
vi.mock('./subscription', () => ({
  isSupportedPushEndpoint: () => true,
  webPushConfig: () => ({
    subject: 'mailto:test@example.test',
    publicKey: 'k',
    privateKey: 'p',
  }),
}));

import { sendAccountPush } from './deliver';

const accountId = '11111111-1111-4111-8111-111111111111';
const conversationId = '22222222-2222-4222-8222-222222222222';
const noteId = '33333333-3333-4333-8333-333333333333';
const userId = '44444444-4444-4444-8444-444444444444';

beforeEach(() => {
  rpc.mockReset();
  send.mockReset();
  rpc.mockResolvedValue({
    data: [{ endpoint: 'https://push.example/1', p256dh: 'a', auth: 'b' }],
    error: null,
  });
  send.mockResolvedValue(undefined);
});

describe('sendAccountPush', () => {
  it('una mención pide destinatarios con la regla de una transferencia', async () => {
    await sendAccountPush({
      accountId,
      userIds: [userId],
      kind: 'mention',
      conversationId,
      noteId,
    });
    expect(rpc).toHaveBeenCalledWith(
      'web_push_recipients',
      expect.objectContaining({ p_kind: 'transfer' })
    );
  });

  it('la carga lleva el tipo y la nota, y nada más', async () => {
    await sendAccountPush({
      accountId,
      userIds: [userId],
      kind: 'mention',
      conversationId,
      noteId,
    });
    expect(JSON.parse(send.mock.calls[0][1])).toEqual({
      kind: 'mention',
      conversationId,
      noteId,
    });
  });

  it('los tipos de antes no cambian', async () => {
    await sendAccountPush({ accountId, kind: 'message', conversationId });
    expect(rpc).toHaveBeenCalledWith(
      'web_push_recipients',
      expect.objectContaining({ p_kind: 'message' })
    );
  });
});
