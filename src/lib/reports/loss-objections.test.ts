import { describe, expect, it } from 'vitest';

import { summarizeAnalysis, type AnalysisItem } from './loss-objections';

let seqCounter = 0;
const item = (extra: Partial<AnalysisItem> = {}): AnalysisItem => ({
  seq: ++seqCounter,
  deal_id: `deal-${seqCounter}`,
  title: `Negocio ${seqCounter}`,
  category: 'price',
  secondary: null,
  label: null,
  quote: null,
  agrees: 'unknown',
  confidence: 'medium',
  reason_id: null,
  reason: null,
  conversation_id: null,
  ...extra,
});

describe('summarizeAnalysis', () => {
  it('cuenta los chats de cada objeción, con su parte', () => {
    const items = [
      ...Array.from({ length: 4 }, () => item({ category: 'price' })),
      item({ category: 'shipping' }),
    ];
    const summary = summarizeAnalysis(items);
    expect(summary.read).toBe(5);
    expect(summary.objections).toMatchObject([
      { category: 'price', chats: 4, share: 0.8 },
      { category: 'shipping', chats: 1, share: 0.2 },
    ]);
  });

  it('hasta tres citas, las de confianza alta primero', () => {
    const items = Array.from({ length: 5 }, (_, i) =>
      item({
        seq: i + 1,
        category: 'price',
        quote: `cita ${i + 1}`,
        confidence: i === 3 ? 'high' : 'medium',
      })
    );
    const [price] = summarizeAnalysis(items).objections;
    expect(price.quotes.map((q) => q.quote)).toEqual([
      'cita 4',
      'cita 1',
      'cita 2',
    ]);
  });

  it('un chat sin cita cuenta pero no aporta cita', () => {
    const [price] = summarizeAnalysis([
      item({ quote: null }),
      item({ quote: 'está muy caro' }),
    ]).objections;
    expect(price.chats).toBe(2);
    expect(price.quotes).toHaveLength(1);
  });

  it('no queda claro va al final aunque sea la mayor', () => {
    const items = [
      item({ category: 'unclear' }),
      item({ category: 'unclear' }),
      item({ category: 'unclear' }),
      item({ category: 'timing' }),
    ];
    expect(summarizeAnalysis(items).objections.map((o) => o.category)).toEqual([
      'timing',
      'unclear',
    ]);
  });

  it('a igualdad de chats, sigue el orden de las categorías', () => {
    const items = [item({ category: 'stock' }), item({ category: 'price' })];
    expect(summarizeAnalysis(items).objections.map((o) => o.category)).toEqual([
      'price',
      'stock',
    ]);
  });

  it('cuándo el chat contradice el motivo', () => {
    const items = [
      item({ reason_id: 'r1', reason: 'Precio', agrees: 'yes' }),
      item({
        reason_id: 'r1',
        reason: 'Precio',
        agrees: 'no',
        category: 'shipping',
      }),
      item({
        reason_id: 'r1',
        reason: 'Precio',
        agrees: 'no',
        category: 'shipping',
      }),
      item({ reason_id: 'r1', reason: 'Precio', agrees: 'unknown' }),
      item({ reason_id: null, agrees: 'no', category: 'stock' }),
    ];
    const summary = summarizeAnalysis(items);
    expect(summary.compared).toBe(3);
    expect(summary.disagree).toBe(2);
    expect(summary.mismatches).toEqual([
      { reason_id: 'r1', reason: 'Precio', category: 'shipping', chats: 2 },
    ]);
  });

  it('sin elementos, todo a cero', () => {
    expect(summarizeAnalysis([])).toEqual({
      read: 0,
      objections: [],
      compared: 0,
      disagree: 0,
      mismatches: [],
    });
  });
});
