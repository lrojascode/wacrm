import { describe, expect, it } from 'vitest';
import {
  campaignWarnings,
  parseLine,
  parseMessagingLimit,
  parseQuality,
  type PhoneHealth,
} from './phone-health';

const ok = (
  extra: Partial<Extract<PhoneHealth, { state: 'ok' }>> = {}
): PhoneHealth => ({
  state: 'ok',
  displayPhoneNumber: '+1 555 0100',
  quality: 'GREEN',
  limit: { kind: 'tier', perDay: 250 },
  line: 'connected',
  checkedAt: '2026-01-01T00:00:00.000Z',
  stale: false,
  ...extra,
});

describe('límite de envío', () => {
  it.each([
    ['TIER_50', 50],
    ['TIER_250', 250],
    ['TIER_2K', 2000],
    ['TIER_100K', 100_000],
  ])('%s', (value, perDay) => {
    expect(parseMessagingLimit(value)).toEqual({ kind: 'tier', perDay });
  });

  it('sin límite', () => {
    expect(parseMessagingLimit('TIER_UNLIMITED')).toEqual({
      kind: 'unlimited',
    });
  });

  it.each(['UNTIERED', 'TIER_NOT_SET', 'TIER_0', '', undefined, null, 250, {}])(
    'no dice nada con %j',
    (value) => {
      expect(parseMessagingLimit(value)).toBeNull();
    }
  );
});

describe('calidad y estado', () => {
  it('solo reconoce los tres colores', () => {
    expect(['GREEN', 'YELLOW', 'RED'].map(parseQuality)).toEqual([
      'GREEN',
      'YELLOW',
      'RED',
    ]);
    expect(['NA', 'UNKNOWN', undefined].map(parseQuality)).toEqual([
      'UNKNOWN',
      'UNKNOWN',
      'UNKNOWN',
    ]);
  });

  it('el estado de la línea', () => {
    expect(parseLine('CONNECTED')).toBe('connected');
    expect(parseLine('FLAGGED')).toBe('attention');
    expect(parseLine('OTRA_COSA')).toBe('unknown');
    expect(parseLine(undefined)).toBe('unknown');
  });
});

describe('avisos antes de enviar', () => {
  it('con destinatarios igual al límite no avisa', () => {
    expect(campaignWarnings(ok(), 250)).toEqual([]);
  });

  it('con uno más avisa', () => {
    expect(campaignWarnings(ok(), 251)).toEqual(['over_limit']);
  });

  it('sin límite no avisa', () => {
    expect(campaignWarnings(ok({ limit: { kind: 'unlimited' } }), 1e6)).toEqual(
      []
    );
  });

  it('línea y calidad baja', () => {
    expect(
      campaignWarnings(ok({ line: 'attention', quality: 'RED' }), 1)
    ).toEqual(['line', 'low_quality']);
  });

  it('sin salud disponible no avisa', () => {
    expect(campaignWarnings(null, 9999)).toEqual([]);
    expect(
      campaignWarnings({ state: 'unavailable', reason: 'meta' }, 9999)
    ).toEqual([]);
    expect(campaignWarnings({ state: 'not_connected' }, 9999)).toEqual([]);
  });
});
