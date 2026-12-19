import { expect, it } from 'vitest';
import { dealChatState, pickCurrentDeal } from './state';

it('prioriza el abierto más reciente y en su ausencia usa el cierre más reciente', () => {
  const open = {
    id: 'a',
    status: 'open',
    updated_at: '2026-12-16T00:00:00Z',
  } as const;
  const won = {
    id: 'b',
    status: 'won',
    updated_at: '2026-12-18T00:00:00Z',
    closed_at: '2026-12-18T00:00:00Z',
  } as const;
  const lost = {
    id: 'c',
    status: 'lost',
    updated_at: '2026-12-19T00:00:00Z',
    closed_at: '2026-12-17T00:00:00Z',
  } as const;
  expect(pickCurrentDeal([won, open, lost])).toEqual({ open, current: open });
  expect(pickCurrentDeal([lost, won])).toEqual({ open: null, current: won });
  expect(dealChatState(open, { role: 'quoting' })).toBe('quoting');
  expect(dealChatState(null)).toBe('none');
});
