import type { ConversionEventName, SkipReason } from './types';

/** Una entrada por anuncio de Meta del contacto (`attribution_events` con `source = 'meta_ads'`). */
export interface AdTouch {
  id: string;
  ctwaClid: string | null;
  occurredAt: string;
}

export interface DecisionInput {
  eventName: ConversionEventName;
  /** Instante de la venta o de la entrada en Cotizando (ISO, UTC). */
  occurredAt: string;
  hasContact: boolean;
  /** Solo `Purchase`. */
  value: number | null;
  currency: string | null;
  /** Días de la ventana de la empresa. */
  windowDays: number;
  /** Entradas por anuncio del contacto, en cualquier orden. */
  touches: readonly AdTouch[];
  /** Solo `QualifiedLead`: la compra de ese negocio ya se envió o está saliendo. */
  purchaseRecorded: boolean;
}

export type Decision =
  | { send: true; touch: AdTouch & { ctwaClid: string } }
  | { send: false; reason: SkipReason; touchId: string | null };

const DAY_MS = 86_400_000;

const skip = (reason: SkipReason, touchId: string | null = null): Decision => ({
  send: false,
  reason,
  touchId,
});

/** Decide si una venta se avisa a Meta y con qué entrada por anuncio. No modifica lo que recibe. */
export function decideConversion(input: DecisionInput): Decision {
  if (input.eventName === 'Purchase') {
    const { value, currency } = input;
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value <= 0 ||
      typeof currency !== 'string' ||
      !/^[A-Z]{3}$/.test(currency)
    ) {
      return skip('invalid_amount');
    }
  }
  if (input.eventName === 'QualifiedLead' && input.purchaseRecorded)
    return skip('after_purchase');
  if (!input.hasContact) return skip('no_contact');

  const sale = Date.parse(input.occurredAt);
  const past = input.touches
    .map((touch) => ({ touch, at: Date.parse(touch.occurredAt) }))
    .filter(({ at }) => Number.isFinite(at) && at <= sale)
    .sort(
      (a, b) =>
        b.at - a.at ||
        (a.touch.id < b.touch.id ? 1 : a.touch.id > b.touch.id ? -1 : 0)
    )
    .map(({ touch, at }) => ({ ...touch, at }));
  if (past.length === 0) return skip('no_ad');

  const from = sale - input.windowDays * DAY_MS;
  const inWindow = past.filter((touch) => touch.at >= from);
  for (const touch of inWindow) {
    const clid = touch.ctwaClid?.trim();
    if (clid) {
      return {
        send: true,
        touch: { id: touch.id, occurredAt: touch.occurredAt, ctwaClid: clid },
      };
    }
  }
  if (inWindow.length > 0) return skip('ad_without_click_id', inWindow[0].id);
  return skip('outside_window', past[0].id);
}
