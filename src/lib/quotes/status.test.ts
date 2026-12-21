import { describe, expect, it } from 'vitest';
import {
  effectiveStatus,
  formatLocalStamp,
  quoteNumberLabel,
  todayIn,
} from './status';

const now = new Date('2026-12-21T12:00:00Z');

describe('effectiveStatus', () => {
  it('«vencida» solo si está enviada y el instante ya pasó', () => {
    expect(
      effectiveStatus(
        { status: 'sent', valid_until: '2026-12-21T11:59:59Z' },
        now
      )
    ).toBe('expired');
    expect(
      effectiveStatus(
        { status: 'sent', valid_until: '2026-12-21T12:00:01Z' },
        now
      )
    ).toBe('sent');
    expect(
      effectiveStatus(
        { status: 'accepted', valid_until: '2026-12-01T00:00:00Z' },
        now
      )
    ).toBe('accepted');
    expect(effectiveStatus({ status: 'sent', valid_until: null }, now)).toBe(
      'sent'
    );
  });
});

describe('formatLocalStamp', () => {
  it('escribe la fecha según el idioma', () => {
    expect(formatLocalStamp('2026-12-26T23:59', 'es', 'days')).toBe(
      '26/12/2026'
    );
    expect(formatLocalStamp('2026-12-22T03:30', 'es', 'hours')).toBe(
      '22/12/2026 03:30'
    );
    expect(formatLocalStamp('2026-12-22T03:30', 'en', 'hours')).toBe(
      '2026-12-22 03:30'
    );
    expect(formatLocalStamp('2026-12-22T03:30', 'ko', 'hours')).toBe(
      '2026. 12. 22. 03:30'
    );
  });

  it('un idioma desconocido usa el inglés', () => {
    expect(formatLocalStamp('2026-12-22T03:30', 'fr', 'days')).toBe(
      '2026-12-22'
    );
  });

  it('un texto que no se entiende da cadena vacía', () => {
    expect(formatLocalStamp('basura', 'es', 'days')).toBe('');
    expect(formatLocalStamp(null, 'es', 'days')).toBe('');
    expect(formatLocalStamp(undefined, 'es', 'hours')).toBe('');
  });
});

describe('todayIn', () => {
  it('da la fecha en la zona de la empresa', () => {
    expect(todayIn('America/Lima', new Date('2026-12-20T03:00:00Z'))).toBe(
      '2026-12-19'
    );
  });
});

describe('quoteNumberLabel', () => {
  it('rellena a cuatro cifras y antepone el prefijo', () => {
    expect(quoteNumberLabel({ number: 42, doc_settings: {} })).toBe('0042');
    expect(
      quoteNumberLabel({ number: 42, doc_settings: { number_prefix: 'A' } })
    ).toBe('A-0042');
    expect(quoteNumberLabel({ number: 12345, doc_settings: {} })).toBe('12345');
    expect(quoteNumberLabel({ number: null, doc_settings: {} })).toBe('');
  });

  it('usa el prefijo de los ajustes si el documento no lo trae', () => {
    expect(quoteNumberLabel({ number: 7, doc_settings: {} }, 'B')).toBe(
      'B-0007'
    );
    expect(
      quoteNumberLabel({ number: 7, doc_settings: { number_prefix: '' } }, 'B')
    ).toBe('0007');
  });
});
