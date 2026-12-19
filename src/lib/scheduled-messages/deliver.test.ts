import { beforeEach, expect, it, vi } from 'vitest';
import { SendMessageError } from '@/lib/whatsapp/send-message-error';
import { deliverScheduledMessage } from './deliver';
const { anchor, canReply, rpc, send, replay } = vi.hoisted(() => ({
  anchor: vi.fn(),
  canReply: vi.fn(),
  rpc: vi.fn(),
  send: vi.fn(),
  replay: vi.fn(),
}));
vi.mock('@/lib/whatsapp/send-message-request', () => ({ findReplay: replay }));
vi.mock('./store', () => ({ lastCustomerMessageAt: anchor }));
vi.mock('@/lib/automations/can-reply', () => ({ canReply }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ rpc }) }));
vi.mock('@/lib/whatsapp/send-message', () => ({
  sendMessageToConversation: send,
}));
const row = {
  account_id: 'empresa-a',
  conversation_id: 'chat-a',
  id: 'programado-a',
  lease_token: 'reserva-a',
  created_by: 'agente-a',
  content_text: 'Mensaje de prueba',
  scheduled_at: '2026-12-01T12:01:00Z',
  anchor_customer_at: '2026-12-01T12:00:00Z',
  cancel_on_reply: true,
  attempts: 1,
};
const now = Date.parse(row.scheduled_at);
beforeEach(() => {
  vi.resetAllMocks();
  anchor.mockResolvedValue(row.anchor_customer_at);
  canReply.mockResolvedValue(true);
  rpc.mockResolvedValue({ data: true, error: null });
  send.mockResolvedValue({ messageId: 'mensaje-a' });
});
it('cancela ante una respuesta posterior sin enviar', async () => {
  anchor.mockResolvedValue('2026-12-01T12:00:30Z');
  expect(
    await deliverScheduledMessage(row, { kind: 'scheduled' }, now)
  ).toEqual({ status: 'cancelled', reason: 'customer_replied' });
  expect(send).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledWith(
    'finish_scheduled_message',
    expect.objectContaining({ p_token: 'reserva-a', p_notify: true })
  );
});
it('el envío manual usa la misma clave idempotente y guarda el identificador', async () => {
  anchor.mockResolvedValue('2026-12-01T12:00:30Z');
  expect(
    await deliverScheduledMessage(
      row,
      { kind: 'manual', userId: 'agente-b' },
      now
    )
  ).toEqual({ status: 'sent', messageId: 'mensaje-a' });
  expect(send).toHaveBeenCalledWith(
    expect.anything(),
    'empresa-a',
    expect.objectContaining({
      senderId: 'agente-b',
      request: expect.objectContaining({
        scope: 'scheduled.message',
        key: row.id,
      }),
    })
  );
  expect(rpc).toHaveBeenCalledWith(
    'finish_scheduled_message',
    expect.objectContaining({
      p_outcome: 'sent',
      p_notify: false,
      p_message: 'mensaje-a',
    })
  );
});
it('distingue un fallo temporal de un resultado de envío incierto', async () => {
  send.mockRejectedValueOnce(
    new SendMessageError('meta_error', 'error de prueba', 502)
  );
  expect(
    await deliverScheduledMessage(row, { kind: 'scheduled' }, now)
  ).toEqual({ status: 'retry' });
  expect(rpc).toHaveBeenLastCalledWith(
    'finish_scheduled_message',
    expect.objectContaining({ p_retry_seconds: 60 })
  );

  send.mockRejectedValueOnce(
    new SendMessageError('send_unconfirmed', 'resultado incierto', 502)
  );
  expect(
    await deliverScheduledMessage(row, { kind: 'scheduled' }, now)
  ).toEqual({ status: 'failed', reason: 'unconfirmed' });
});
it('un error al finalizar se propaga sin intentar otro envío', async () => {
  rpc.mockResolvedValue({ error: new Error('fallo al finalizar') });
  await expect(
    deliverScheduledMessage(row, { kind: 'scheduled' }, now)
  ).rejects.toThrow('fallo al finalizar');
  expect(send).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledTimes(1);
});

it('recupera un envío confirmado aunque ya se haya cerrado la ventana', async () => {
  replay.mockResolvedValue({
    status: 200,
    body: { message_id: 'mensaje-confirmado' },
  });
  const after = Date.parse('2026-12-03T12:00:00Z');
  expect(
    await deliverScheduledMessage(
      { ...row, attempts: 2 },
      { kind: 'scheduled' },
      after
    )
  ).toEqual({ status: 'sent', messageId: 'mensaje-confirmado' });
  expect(anchor).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});
