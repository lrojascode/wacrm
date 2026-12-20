import { describe, expect, it } from 'vitest';
import {
  buildMetaEventsBody,
  maskForStorage,
  type MetaEventInput,
} from './payload';

const CLID =
  'ARAkLkA8rmlFeiCktEJQ-QTwRiyYHAFDLMNDBH0CD3qpjd0HR4irJ6LEkR7JwFF4XvnO2E4Nx0-eM-GABDLOPaOdRMv-_zfUQ2a';
const purchase: MetaEventInput = {
  eventName: 'Purchase',
  eventId: 'deal-3f1c0000-0000-4000-8000-000000000001-purchase',
  occurredAt: '2026-12-17T00:00:00Z',
  wabaId: '100000000000001',
  ctwaClid: CLID,
  value: 150.5,
  currency: 'PEN',
};
const lead: MetaEventInput = {
  eventName: 'QualifiedLead',
  eventId: 'deal-3f1c0000-0000-4000-8000-000000000001-qualified',
  occurredAt: '2026-12-17T00:00:00Z',
  wabaId: '100000000000001',
  ctwaClid: CLID,
};

describe('buildMetaEventsBody', () => {
  it('el cuerpo de una compra es exactamente el previsto', () => {
    expect(buildMetaEventsBody(purchase)).toEqual({
      data: [
        {
          event_name: 'Purchase',
          event_time: 1797465600,
          event_id: 'deal-3f1c0000-0000-4000-8000-000000000001-purchase',
          action_source: 'business_messaging',
          messaging_channel: 'whatsapp',
          user_data: {
            whatsapp_business_account_id: '100000000000001',
            ctwa_clid: CLID,
          },
          custom_data: { currency: 'PEN', value: 150.5 },
        },
      ],
    });
  });

  it('el de un cliente potencial no lleva monto', () => {
    const body = buildMetaEventsBody(lead);
    expect(body.data[0].event_name).toBe('QualifiedLead');
    expect('custom_data' in body.data[0]).toBe(false);
  });

  it('la hora es la de la venta, en segundos', () => {
    expect(buildMetaEventsBody(purchase).data[0].event_time).toBe(1797465600);
    expect(
      buildMetaEventsBody({
        ...purchase,
        occurredAt: '2026-12-17T00:00:00.999Z',
      }).data[0].event_time
    ).toBe(1797465600);
  });

  it('la cuenta de WhatsApp viaja como texto', () => {
    const body = buildMetaEventsBody({
      ...purchase,
      wabaId: 100000000000001 as unknown as string,
    });
    expect(typeof body.data[0].user_data.whatsapp_business_account_id).toBe(
      'string'
    );
  });

  it('el código de prueba solo va si lo hay', () => {
    expect(
      buildMetaEventsBody({ ...purchase, testEventCode: 'TEST1' })
        .test_event_code
    ).toBe('TEST1');
    for (const testEventCode of [null, '', undefined]) {
      expect(
        'test_event_code' in buildMetaEventsBody({ ...purchase, testEventCode })
      ).toBe(false);
    }
  });

  it('el monto se redondea a dos decimales', () => {
    expect(
      buildMetaEventsBody({ ...purchase, value: 10.005 }).data[0].custom_data
        ?.value
    ).toBe(10.01);
    expect(
      buildMetaEventsBody({ ...purchase, value: 150.5 }).data[0].custom_data
        ?.value
    ).toBe(150.5);
  });

  it('acepta cualquier moneda ISO', () => {
    expect(
      buildMetaEventsBody({ ...purchase, currency: 'USD' }).data[0].custom_data
        ?.currency
    ).toBe('USD');
  });

  it('no viaja nada más', () => {
    const body = buildMetaEventsBody({ ...purchase, testEventCode: 'T' });
    expect(Object.keys(body).sort()).toEqual(['data', 'test_event_code']);
    expect(Object.keys(body.data[0]).sort()).toEqual([
      'action_source',
      'custom_data',
      'event_id',
      'event_name',
      'event_time',
      'messaging_channel',
      'user_data',
    ]);
    expect(Object.keys(body.data[0].user_data).sort()).toEqual([
      'ctwa_clid',
      'whatsapp_business_account_id',
    ]);
    expect(Object.keys(body.data[0].custom_data!).sort()).toEqual([
      'currency',
      'value',
    ]);
  });
});

describe('maskForStorage', () => {
  it('lo guardado no lleva el clic entero', () => {
    const body = buildMetaEventsBody(purchase);
    const text = JSON.stringify(maskForStorage(body));
    expect(text).not.toContain(CLID);
    expect(text).toContain(CLID.slice(0, 6));
    expect(body.data[0].user_data.ctwa_clid).toBe(CLID);
  });
});
