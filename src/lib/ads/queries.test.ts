// Mapeo de `loadCampaigns` sin base: coincidencia con el filtro y prefijos.
import { describe, expect, it } from 'vitest';

import { loadCampaigns } from './queries';

const range = {
  since: new Date('2026-01-01T12:00:00Z'),
  until: new Date('2026-02-01T12:00:00Z'),
};

const row = (id: string, matches?: boolean) => ({
  id,
  name: id,
  platform: 'meta',
  effective_status: null,
  currency: 'PEN',
  is_manual: false,
  spend: [],
  impressions: 0,
  clicks: 0,
  messaging_started: null,
  leads: 0,
  deals_won: 0,
  revenue: [],
  ...(matches === undefined ? {} : { matches_filter: matches }),
});

function fakeDb(
  accounts: { campaign_name_prefix: string | null }[],
  rows: unknown[] = []
) {
  return {
    from: () => ({
      select: async () => ({
        data: accounts,
        error: null,
        count: accounts.length,
      }),
    }),
    rpc: async () => ({ data: rows, error: null }),
  } as unknown as Parameters<typeof loadCampaigns>[0];
}

describe('loadCampaigns', () => {
  it('marca fuera del filtro solo las filas con matches_filter en falso', async () => {
    const db = fakeDb([], [row('a', true), row('b', false), row('c')]);
    const { campaigns } = await loadCampaigns(db, range);
    expect(campaigns.map((c) => c.matchesFilter)).toEqual([true, false, true]);
  });

  it('devuelve los prefijos sin duplicados ni nulos', async () => {
    const db = fakeDb(
      ['VENTAS-', null, 'VENTAS-', 'SEDE-'].map((campaign_name_prefix) => ({
        campaign_name_prefix,
      }))
    );
    const result = await loadCampaigns(db, range);
    expect(result.namePrefixes).toEqual(['VENTAS-', 'SEDE-']);
    expect(result.hasAdAccounts).toBe(true);
  });

  it('sin cuentas publicitarias no hay prefijos', async () => {
    expect(await loadCampaigns(fakeDb([]), range)).toEqual({
      campaigns: [],
      hasAdAccounts: false,
      namePrefixes: [],
    });
  });
});
