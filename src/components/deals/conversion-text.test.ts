import { describe, expect, it } from 'vitest';

import {
  CONVERSION_REASONS,
  CONVERSION_STATUSES,
} from '@/lib/conversions/types';
import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import ko from '../../../messages/ko.json';
import { reasonText } from './conversion-text';

const idiomas = { es, en, ko };

describe('textos de los envíos', () => {
  it('todo motivo tiene texto en los tres idiomas', () => {
    for (const [idioma, mensajes] of Object.entries(idiomas)) {
      const motivos = mensajes.Conversions.reason as Record<string, string>;
      for (const motivo of [
        ...CONVERSION_REASONS,
        'outside_window_days',
        'other',
      ])
        expect(motivos[motivo], `${idioma}.${motivo}`).toBeTruthy();
    }
  });

  it('todo estado tiene texto en los tres idiomas', () => {
    for (const [idioma, mensajes] of Object.entries(idiomas)) {
      const estados = mensajes.Conversions.status as Record<string, string>;
      for (const estado of CONVERSION_STATUSES)
        expect(estados[estado], `${idioma}.${estado}`).toBeTruthy();
    }
  });

  it('un motivo fuera de ventana dice los días; uno desconocido cae en «otro»', () => {
    const t = (key: string, values?: Record<string, string | number>) =>
      `${key}:${values?.days ?? ''}`;
    expect(reasonText({ reason: 'outside_window', window_days: 7 }, t)).toBe(
      'outside_window_days:7'
    );
    expect(reasonText({ reason: 'outside_window', window_days: null }, t)).toBe(
      'outside_window:'
    );
    expect(reasonText({ reason: 'inventado', window_days: null }, t)).toBe(
      'other:'
    );
    expect(reasonText({ reason: null, window_days: null }, t)).toBe('other:');
  });
});
