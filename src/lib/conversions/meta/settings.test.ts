import { describe, expect, it } from 'vitest';
import { parseSettingsPatch } from './settings';

const okValue = (body: unknown) => {
  const r = parseSettingsPatch(body);
  if (!r.ok) throw new Error(`rechazado: ${r.field}`);
  return r.patch;
};
const failField = (body: unknown) => {
  const r = parseSettingsPatch(body);
  if (r.ok) throw new Error('debía rechazarse');
  return r.field;
};

describe('parseSettingsPatch', () => {
  it('acepta una ventana de 1 a 30 días enteros', () => {
    expect(okValue({ attribution_window_days: 7 })).toEqual({
      attribution_window_days: 7,
    });
    expect(okValue({ attribution_window_days: 1 })).toBeTruthy();
    expect(okValue({ attribution_window_days: 30 })).toBeTruthy();
  });

  it.each([0, 31, 7.5, '7', null, NaN])('rechaza la ventana %j', (value) => {
    expect(failField({ attribution_window_days: value })).toBe(
      'attribution_window_days'
    );
  });

  it('el conjunto de datos va sin espacios', () => {
    expect(okValue({ dataset_id: ' 900000000000001 ' })).toEqual({
      dataset_id: '900000000000001',
    });
    expect(okValue({ dataset_id: null })).toEqual({ dataset_id: null });
  });

  it.each(['12ab', '1234', '', 12345678])('rechaza el conjunto %j', (value) => {
    expect(failField({ dataset_id: value })).toBe('dataset_id');
  });

  it('un token vacío vale como quitarlo', () => {
    expect(okValue({ access_token: '' })).toEqual({ access_token: null });
    expect(okValue({ access_token: null })).toEqual({ access_token: null });
    expect(okValue({ access_token: '  token-sintetico-valido-0001 ' })).toEqual(
      {
        access_token: 'token-sintetico-valido-0001',
      }
    );
  });

  it.each(['corto', 'token-sintetico con espacio-0001', 'x'.repeat(2001), 7])(
    'rechaza el token %j',
    (value) => {
      expect(failField({ access_token: value })).toBe('access_token');
    }
  );

  it('el código de prueba', () => {
    expect(okValue({ test_event_code: '' })).toEqual({ test_event_code: null });
    expect(okValue({ test_event_code: ' TEST1234 ' })).toEqual({
      test_event_code: 'TEST1234',
    });
    expect(failField({ test_event_code: 'TEST 1' })).toBe('test_event_code');
    expect(failField({ test_event_code: 'x'.repeat(65) })).toBe(
      'test_event_code'
    );
  });

  it('los interruptores son booleanos de verdad', () => {
    expect(okValue({ enabled: true })).toEqual({ enabled: true });
    expect(okValue({ qualified_lead_enabled: false })).toEqual({
      qualified_lead_enabled: false,
    });
    expect(failField({ enabled: 'true' })).toBe('enabled');
    expect(failField({ qualified_lead_enabled: 1 })).toBe(
      'qualified_lead_enabled'
    );
  });

  it.each([{}, null, [], 'texto', 5, { enabled: true, otra: 1 }])(
    'un cuerpo que no vale: %j',
    (body) => {
      expect(failField(body)).toBe('body');
    }
  );

  it('señala la primera clave que no vale', () => {
    expect(failField({ enabled: true, attribution_window_days: 99 })).toBe(
      'attribution_window_days'
    );
  });
});
