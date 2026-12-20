import { describe, expect, it } from 'vitest';
import {
  decideConversion,
  type AdTouch,
  type DecisionInput,
} from './eligibility';

const SALE = '2026-06-10T12:00:00Z';
const saleMs = Date.parse(SALE);
const DAY = 86_400_000;
const ago = (ms: number) => new Date(saleMs - ms).toISOString();
const touch = (
  id: string,
  ms: number,
  clid: string | null = 'CLID-' + id
): AdTouch => ({
  id,
  ctwaClid: clid,
  occurredAt: ago(ms),
});

const base: DecisionInput = {
  eventName: 'Purchase',
  occurredAt: SALE,
  hasContact: true,
  value: 150,
  currency: 'PEN',
  windowDays: 7,
  touches: [],
  purchaseRecorded: false,
};

type Case = [
  string,
  Partial<DecisionInput>,
  (
    | { send: true; id: string }
    | { send: false; reason: string; touchId: string | null }
  ),
];

const cases: Case[] = [
  [
    '1 con clic hace 2 días envía',
    { touches: [touch('a', 2 * DAY)] },
    { send: true, id: 'a' },
  ],
  ['2 sin entradas', {}, { send: false, reason: 'no_ad', touchId: null }],
  [
    '3 hace 8 días',
    { touches: [touch('a', 8 * DAY)] },
    { send: false, reason: 'outside_window', touchId: 'a' },
  ],
  [
    '4 justo en el borde',
    { touches: [touch('a', 7 * DAY)] },
    { send: true, id: 'a' },
  ],
  [
    '5 un milisegundo fuera',
    { touches: [touch('a', 7 * DAY + 1)] },
    { send: false, reason: 'outside_window', touchId: 'a' },
  ],
  [
    '6 sin clic',
    { touches: [touch('a', DAY, null)] },
    { send: false, reason: 'ad_without_click_id', touchId: 'a' },
  ],
  [
    '7 sin clic reciente y con clic anterior',
    { touches: [touch('a', DAY, null), touch('b', 3 * DAY)] },
    { send: true, id: 'b' },
  ],
  [
    '8 con clic fuera de ventana',
    { touches: [touch('a', DAY, null), touch('b', 9 * DAY)] },
    { send: false, reason: 'ad_without_click_id', touchId: 'a' },
  ],
  [
    '9 la última de dos',
    { touches: [touch('a', 5 * DAY), touch('b', 2 * DAY)] },
    { send: true, id: 'b' },
  ],
  [
    '10 posterior a la venta',
    { touches: [touch('a', -60_000)] },
    { send: false, reason: 'no_ad', touchId: null },
  ],
  [
    '11 posterior y anterior',
    { touches: [touch('a', -60_000), touch('b', 4 * DAY)] },
    { send: true, id: 'b' },
  ],
  [
    '12 sin contacto',
    { hasContact: false, touches: [touch('a', 2 * DAY)] },
    { send: false, reason: 'no_contact', touchId: null },
  ],
  [
    '13 monto cero',
    { value: 0, touches: [touch('a', 2 * DAY)] },
    { send: false, reason: 'invalid_amount', touchId: null },
  ],
  [
    '14 monto nulo',
    { value: null, touches: [touch('a', 2 * DAY)] },
    { send: false, reason: 'invalid_amount', touchId: null },
  ],
  [
    '15 moneda inválida',
    { currency: 'SOLES', touches: [touch('a', 2 * DAY)] },
    { send: false, reason: 'invalid_amount', touchId: null },
  ],
  [
    '16 cliente potencial sin monto',
    {
      eventName: 'QualifiedLead',
      value: null,
      currency: null,
      touches: [touch('a', 2 * DAY)],
    },
    { send: true, id: 'a' },
  ],
  [
    '17 cliente potencial tras la compra',
    {
      eventName: 'QualifiedLead',
      purchaseRecorded: true,
      touches: [touch('a', 2 * DAY)],
    },
    { send: false, reason: 'after_purchase', touchId: null },
  ],
  [
    '18 ventana de 14 días',
    { windowDays: 14, touches: [touch('a', 10 * DAY)] },
    { send: true, id: 'a' },
  ],
  [
    '19 clic en blanco',
    { touches: [touch('a', DAY, '   ')] },
    { send: false, reason: 'ad_without_click_id', touchId: 'a' },
  ],
  [
    '20 fecha inválida',
    { touches: [{ id: 'a', ctwaClid: 'X', occurredAt: 'no es fecha' }] },
    { send: false, reason: 'no_ad', touchId: null },
  ],
  [
    '21 mismo instante: id mayor',
    { touches: [touch('a', DAY), touch('b', DAY)] },
    { send: true, id: 'b' },
  ],
];

describe('decideConversion', () => {
  it.each(cases)('%s', (_name, patch, expected) => {
    const decision = decideConversion({ ...base, ...patch });
    if (expected.send) {
      expect(decision.send).toBe(true);
      if (decision.send) expect(decision.touch.id).toBe(expected.id);
    } else {
      expect(decision).toEqual({
        send: false,
        reason: expected.reason,
        touchId: expected.touchId,
      });
    }
  });

  it('recorta el clic de la entrada elegida', () => {
    const d = decideConversion({
      ...base,
      touches: [touch('a', DAY, '  abc  ')],
    });
    expect(d.send && d.touch.ctwaClid).toBe('abc');
  });

  it('funciona con cualquier moneda ISO, no solo PEN', () => {
    for (const currency of ['PEN', 'USD', 'COP']) {
      expect(
        decideConversion({ ...base, currency, touches: [touch('a', DAY)] }).send
      ).toBe(true);
    }
  });

  it('no cambia lo que recibe', () => {
    const touches = [
      touch('a', 5 * DAY),
      touch('b', 2 * DAY),
      touch('c', 3 * DAY),
    ];
    const snapshot = structuredClone(touches);
    decideConversion({ ...base, touches });
    expect(touches).toEqual(snapshot);
  });
});
