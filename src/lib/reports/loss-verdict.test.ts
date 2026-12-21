import { describe, expect, it } from 'vitest';

import { LOSS_OBJECTIONS } from './loss-objections';
import {
  lossAnalysisPrompt,
  parseLossVerdict,
  redactQuote,
} from './loss-verdict';

const CUSTOMER =
  'está muy caro, en otro lado me lo dejan a 80\nmi correo es ana@example.com y mi número 987 654 321';

const EJEMPLO = {
  category: 'price',
  secondary: 'shipping',
  label: 'Pidió descuento por llevar tres',
  quote: 'está muy caro, en otro lado me lo dejan a 80',
  agrees_with_seller: 'no',
  confidence: 'high',
};
const json = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ ...EJEMPLO, ...extra });

describe('lossAnalysisPrompt', () => {
  it('las instrucciones llevan el motivo marcado, saneado', () => {
    expect(lossAnalysisPrompt('Precio "alto"\nx')).toContain(
      '"Precio  alto  x"'
    );
    expect(lossAnalysisPrompt(null)).toContain('"none"');
    for (const prompt of [
      lossAnalysisPrompt('Precio'),
      lossAnalysisPrompt(null),
    ]) {
      for (const key of LOSS_OBJECTIONS) expect(prompt).toContain(`- ${key}:`);
    }
  });

  it('el motivo se corta a 60 caracteres', () => {
    expect(lossAnalysisPrompt('x'.repeat(100))).toContain(
      `"${'x'.repeat(60)}"`
    );
  });
});

describe('parseLossVerdict', () => {
  it('una salida correcta', () => {
    expect(parseLossVerdict(json(), CUSTOMER)).toEqual({
      category: 'price',
      secondary: 'shipping',
      label: 'Pidió descuento por llevar tres',
      quote: 'está muy caro, en otro lado me lo dejan a 80',
      agrees: 'no',
      confidence: 'high',
    });
  });

  it('tolera vallas de código y texto alrededor', () => {
    expect(
      parseLossVerdict('```json\n' + json() + '\n```', CUSTOMER)
    ).not.toBeNull();
    expect(parseLossVerdict('Here it is: ' + json(), CUSTOMER)).not.toBeNull();
  });

  it('sin JSON, o con una categoría desconocida, no vale', () => {
    for (const raw of [
      'no sé',
      '[]',
      '{"category":"barato","confidence":"high"}',
      '{"category":"price"}',
    ]) {
      expect(parseLossVerdict(raw, CUSTOMER)).toBeNull();
    }
  });

  it('una segunda categoría que no vale se descarta sin invalidar', () => {
    for (const secondary of ['unclear', 'price', 7]) {
      const verdict = parseLossVerdict(json({ secondary }), CUSTOMER);
      expect(verdict).not.toBeNull();
      expect(verdict?.secondary).toBeNull();
    }
  });

  it('una cita que no escribió el cliente se descarta', () => {
    const verdict = parseLossVerdict(
      json({ quote: 'me parece carísimo' }),
      CUSTOMER
    );
    expect(verdict).not.toBeNull();
    expect(verdict?.quote).toBeNull();
  });

  it('la cita se compara sin mayúsculas ni espacios de más', () => {
    const verdict = parseLossVerdict(
      json({ quote: '  ESTÁ MUY   CARO ' }),
      CUSTOMER
    );
    expect(verdict?.quote).not.toBeNull();
  });

  it('la cita no lleva correos ni teléfonos', () => {
    const verdict = parseLossVerdict(
      json({ quote: 'mi correo es ana@example.com y mi número 987 654 321' }),
      CUSTOMER
    );
    expect(verdict?.quote).toBe('mi correo es ••• y mi número •••');
  });

  it('una cita larga se corta en 160 caracteres', () => {
    const long = Array.from({ length: 60 }, () => 'palabra').join(' ');
    const verdict = parseLossVerdict(json({ quote: long }), long);
    expect(verdict?.quote?.length).toBeLessThanOrEqual(160);
    expect(verdict?.quote?.endsWith('…')).toBe(true);
    expect(redactQuote(long).length).toBeLessThanOrEqual(160);
  });

  it('sin motivo claro no hay acuerdo ni desacuerdo', () => {
    expect(
      parseLossVerdict(
        json({ category: 'unclear', agrees_with_seller: 'no' }),
        CUSTOMER
      )?.agrees
    ).toBe('unknown');
    expect(
      parseLossVerdict(json({ agrees_with_seller: 'quizá' }), CUSTOMER)?.agrees
    ).toBe('unknown');
  });

  it('la etiqueta se limpia y se corta a 80', () => {
    const verdict = parseLossVerdict(
      json({ label: `  Muy   caro \n ${'x'.repeat(200)}` }),
      CUSTOMER
    );
    expect(verdict?.label?.startsWith('Muy caro x')).toBe(true);
    expect(verdict?.label?.length).toBe(80);
    expect(
      parseLossVerdict(json({ label: '   ' }), CUSTOMER)?.label
    ).toBeNull();
  });
});
