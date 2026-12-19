import { beforeEach, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_SCHEDULE } from './schedule';
import { sendAwayNoticeIfClosed } from './away-notice';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  load: vi.fn(),
  resolve: vi.fn(),
  persist: vi.fn(),
  send: vi.fn(),
  outcome: vi.fn(),
  failure: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({ from: mocks.from, rpc: mocks.rpc }),
}));
vi.mock('./settings', () => ({ loadBusinessHours: mocks.load }));
vi.mock('@/lib/whatsapp/meta-api', () => ({ sendTextMessage: mocks.send }));
vi.mock('@/lib/whatsapp/send-message-common', () => ({
  resolveEngineRecipient: mocks.resolve,
  persistBotMessage: mocks.persist,
  sendFailureKind: mocks.failure,
  sendWithPhoneVariants: (
    _phone: string,
    send: (to: string) => Promise<string>
  ) => send('destino'),
}));

const now = new Date('2026-12-19T10:00:00Z');
const input = {
  accountId: 'empresa',
  conversationId: 'chat',
  contactId: 'contacto',
  wamid: 'mensaje',
  messageType: 'text',
  messageAt: now,
  canReply: true,
  flowConsumed: false,
  now,
};

const reservation = vi.fn();
const filters = vi.fn();
const update = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  const query = {
    eq: filters,
    select: vi.fn().mockReturnThis(),
    update,
    maybeSingle: mocks.outcome,
  };
  filters.mockReturnValue(query);
  update.mockReturnValue(query);
  mocks.from.mockReturnValue(query);
  mocks.outcome.mockResolvedValue({ data: null });
  mocks.rpc.mockReturnValue({ maybeSingle: reservation });
  reservation.mockResolvedValue({ data: { notice_id: 'aviso' } });
  mocks.load.mockResolvedValue({
    awayEnabled: true,
    schedule: DEFAULT_SCHEDULE,
    message: 'Volvemos pronto.',
    pause: null,
    timeZone: 'America/Lima',
  });
  mocks.resolve.mockResolvedValue({ phone: 'destino', line: {} });
  mocks.send.mockResolvedValue('aviso-meta');
});

it('omite mensajes que contestó un flujo o que se recibieron demasiado tarde', async () => {
  expect(await sendAwayNoticeIfClosed({ ...input, flowConsumed: true })).toBe(
    'flow_answered'
  );
  expect(
    await sendAwayNoticeIfClosed({ ...input, messageType: 'reaction' })
  ).toBe('not_a_customer_message');
  expect(
    await sendAwayNoticeIfClosed({
      ...input,
      messageAt: new Date('2026-12-18T10:00:00Z'),
    })
  ).toBe('too_old');
  expect(mocks.load).not.toHaveBeenCalled();
});

it('reserva por empresa y registra el envío antes de guardar el aviso en el chat', async () => {
  await expect(sendAwayNoticeIfClosed(input)).resolves.toBe('sent');
  expect(mocks.load).toHaveBeenCalledWith(
    expect.anything() as SupabaseClient,
    'empresa'
  );
  expect(mocks.rpc).toHaveBeenCalledWith(
    'claim_away_notice',
    expect.objectContaining({
      p_account: 'empresa',
      p_conversation: 'chat',
      p_contact: 'contacto',
      p_wamid: 'mensaje',
    })
  );
  expect(filters).toHaveBeenCalledWith('account_id', 'empresa');
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({
      status: 'sent',
      whatsapp_message_id: 'aviso-meta',
    })
  );
  expect(update.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.persist.mock.invocationCallOrder[0]
  );
  expect(mocks.persist).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ accountId: 'empresa' }),
    'aviso-meta',
    {
      content_type: 'text',
      content_text: 'Volvemos pronto.',
      away_notice: true,
    },
    'Volvemos pronto.'
  );
});

it('omite el aviso si la IA respondió o si un envío anterior ya lo reservó', async () => {
  mocks.outcome.mockResolvedValueOnce({ data: { outcome: 'replied' } });
  expect(await sendAwayNoticeIfClosed(input)).toBe('ai_replied');
  expect(mocks.rpc).not.toHaveBeenCalled();
  reservation.mockResolvedValueOnce({ data: { skipped: 'already_notified' } });
  expect(await sendAwayNoticeIfClosed(input)).toBe('already_notified');
  expect(mocks.send).not.toHaveBeenCalled();
});

it('registra un envío incierto sin guardar un mensaje confirmado', async () => {
  mocks.send.mockRejectedValue(new Error('Sin confirmación'));
  mocks.failure.mockReturnValue('unknown');
  expect(await sendAwayNoticeIfClosed(input)).toBe('unconfirmed');
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({ status: 'unconfirmed' })
  );
  expect(mocks.persist).not.toHaveBeenCalled();
});
