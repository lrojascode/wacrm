import { beforeEach, expect, it, vi } from 'vitest';

import { MediaUnavailableError } from '@/lib/storage/media-access';

const state = vi.hoisted(() => ({
  handler: null as
    null | ((payload: { broadcastId: string }, job: unknown) => Promise<void>),
  outcomes: [] as Array<Record<string, unknown>>,
  send: vi.fn(),
}));

vi.mock('@/lib/jobs', () => ({
  drainJobs: vi.fn(),
  enqueue: vi.fn(),
  registerHandler: (kind: string, handler: typeof state.handler) => {
    if (kind === 'campaign.send') state.handler = handler;
  },
}));
vi.mock('@/lib/whatsapp/meta-api', () => ({ sendTemplateMessage: state.send }));
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'token' }));
vi.mock('@/lib/whatsapp/template-row', () => ({
  loadTemplateRow: async () => null,
  TemplateMalformedError: class extends Error {},
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const query: Record<string, unknown> = {
        select: () => query,
        eq: () => query,
        in: () => query,
        update: (values: Record<string, unknown>) => {
          if (
            table === 'broadcast_recipients' &&
            values.status !== 'unconfirmed'
          )
            state.outcomes.push(values);
          return query;
        },
        maybeSingle: async () => ({
          data:
            table === 'broadcasts'
              ? { template_name: 't', template_language: 'es' }
              : { phone_number_id: 'line', access_token: 'x' },
          error: null,
        }),
        then: (done: (v: unknown) => unknown) =>
          done({ data: [], error: null }),
      };
      return query;
    },
    rpc: () => ({
      single: async () => ({
        data: { state: 'send', recipient_id: 'r', phone: '51999999999' },
        error: null,
      }),
    }),
  }),
}));

import './broadcast-core';

beforeEach(() => {
  state.outcomes = [];
});

it('si Storage falla al firmar, esa persona queda pendiente', async () => {
  state.send.mockRejectedValue(new MediaUnavailableError());
  await expect(
    state.handler!(
      { broadcastId: 'b' },
      { accountId: 'a', attempt: 1, signal: new AbortController().signal }
    )
  ).rejects.toBeInstanceOf(MediaUnavailableError);
  expect(state.outcomes).toEqual([{ status: 'pending', attempted_at: null }]);
  expect(state.send).toHaveBeenCalledWith(
    expect.objectContaining({ accountId: 'a' })
  );
});
