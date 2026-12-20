import type { ConversionEventName } from '../types';

/** Nombre con el que Meta recibe la entrada en Cotizando. Único sitio. */
export const QUALIFIED_LEAD_EVENT = 'QualifiedLead';

export interface MetaEventInput {
  eventName: ConversionEventName;
  /** `conversion_events.event_id`. */
  eventId: string;
  /** Instante de la venta (ISO). */
  occurredAt: string;
  wabaId: string;
  ctwaClid: string;
  /** Solo `Purchase`. */
  value?: number | null;
  currency?: string | null;
  testEventCode?: string | null;
}

export interface MetaEvent {
  event_name: string;
  event_time: number;
  event_id: string;
  action_source: 'business_messaging';
  messaging_channel: 'whatsapp';
  user_data: { whatsapp_business_account_id: string; ctwa_clid: string };
  custom_data?: { currency: string; value: number };
}
export interface MetaEventsBody {
  data: [MetaEvent];
  test_event_code?: string;
}

/** Cuerpo de la petición de eventos. La hora es la de la venta, no la del envío. */
export function buildMetaEventsBody(input: MetaEventInput): MetaEventsBody {
  const event: MetaEvent = {
    event_name:
      input.eventName === 'Purchase' ? 'Purchase' : QUALIFIED_LEAD_EVENT,
    event_time: Math.floor(Date.parse(input.occurredAt) / 1000),
    event_id: input.eventId,
    action_source: 'business_messaging',
    messaging_channel: 'whatsapp',
    user_data: {
      whatsapp_business_account_id: String(input.wabaId),
      ctwa_clid: input.ctwaClid,
    },
  };
  if (input.eventName === 'Purchase') {
    event.custom_data = {
      currency: input.currency as string,
      value: Math.round((input.value as number) * 100) / 100,
    };
  }
  const body: MetaEventsBody = { data: [event] };
  if (typeof input.testEventCode === 'string' && input.testEventCode !== '') {
    body.test_event_code = input.testEventCode;
  }
  return body;
}

/** Copia para guardar: el identificador de clic queda en sus 6 primeros caracteres. */
export function maskForStorage(body: MetaEventsBody): Record<string, unknown> {
  const copy = structuredClone(body);
  const userData = copy.data[0]?.user_data;
  if (userData && typeof userData.ctwa_clid === 'string') {
    userData.ctwa_clid = userData.ctwa_clid.slice(0, 6) + '…';
  }
  return copy as unknown as Record<string, unknown>;
}
