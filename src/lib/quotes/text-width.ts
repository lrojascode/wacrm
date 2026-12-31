import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Ancho de un texto con las tipografías del documento, leído de sus tablas
// (cmap, hmtx). Sirve para partir renglones donde de verdad se acaban: un
// recuento de caracteres corta los nombres en mayúsculas antes de tiempo o
// los deja salirse de la columna.

export type TextWeight = 400 | 700;
type Weight = TextWeight;

interface Metrics {
  unitsPerEm: number;
  ascender: number;
  descender: number;
  advance: (codePoint: number) => number;
}

const FILES: Record<Weight, string> = {
  400: 'Inter-Regular.ttf',
  700: 'Inter-SemiBold.ttf',
};

const cache = new Map<Weight, Metrics>();

function readMetrics(weight: Weight): Metrics {
  const buf = readFileSync(
    join(process.cwd(), 'public/fonts/quotes', FILES[weight])
  );
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tables = new Map<string, number>();
  for (let i = 0; i < view.getUint16(4); i++) {
    const rec = 12 + i * 16;
    tables.set(buf.toString('latin1', rec, rec + 4), view.getUint32(rec + 8));
  }
  const table = (tag: string) => {
    const at = tables.get(tag);
    if (at === undefined) throw new Error(`sin tabla ${tag}`);
    return at;
  };
  const unitsPerEm = view.getUint16(table('head') + 18);
  const metricsCount = view.getUint16(table('hhea') + 34);
  const ascender = view.getInt16(table('hhea') + 4);
  const descender = view.getInt16(table('hhea') + 6);
  const hmtx = table('hmtx');
  const advanceOfGlyph = (glyph: number) =>
    view.getUint16(hmtx + 4 * Math.min(glyph, metricsCount - 1));

  // Del punto de código al glifo: la subtabla 12 si la hay, si no la 4.
  const cmap = table('cmap');
  let format12 = -1;
  let format4 = -1;
  for (let i = 0; i < view.getUint16(cmap + 2); i++) {
    const at = cmap + view.getUint32(cmap + 4 + i * 8 + 4);
    const format = view.getUint16(at);
    if (format === 12 && format12 < 0) format12 = at;
    if (format === 4 && format4 < 0) format4 = at;
  }
  const glyphOf = (cp: number): number => {
    if (format12 >= 0) {
      const groups = view.getUint32(format12 + 12);
      for (let g = 0; g < groups; g++) {
        const rec = format12 + 16 + g * 12;
        const start = view.getUint32(rec);
        if (cp >= start && cp <= view.getUint32(rec + 4))
          return view.getUint32(rec + 8) + (cp - start);
      }
      return 0;
    }
    if (format4 < 0 || cp > 0xffff) return 0;
    const segX2 = view.getUint16(format4 + 6);
    const ends = format4 + 14;
    const starts = ends + segX2 + 2;
    const deltas = starts + segX2;
    const offsets = deltas + segX2;
    for (let s = 0; s < segX2; s += 2) {
      if (cp > view.getUint16(ends + s)) continue;
      const start = view.getUint16(starts + s);
      if (cp < start) return 0;
      const delta = view.getInt16(deltas + s);
      const offset = view.getUint16(offsets + s);
      if (offset === 0) return (cp + delta) & 0xffff;
      const glyph = view.getUint16(offsets + s + offset + 2 * (cp - start));
      return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
    }
    return 0;
  };

  const advances = new Map<number, number>();
  return {
    unitsPerEm,
    ascender,
    descender,
    advance: (cp) => {
      let value = advances.get(cp);
      if (value === undefined) {
        value = advanceOfGlyph(glyphOf(cp));
        advances.set(cp, value);
      }
      return value;
    },
  };
}

function metrics(weight: Weight): Metrics {
  let found = cache.get(weight);
  if (!found) {
    found = readMetrics(weight);
    cache.set(weight, found);
  }
  return found;
}

/** Avance de un carácter en fracción de eme (1 = el tamaño de la letra). */
export function advanceEm(codePoint: number, weight: Weight): number {
  const m = metrics(weight);
  return m.advance(codePoint) / m.unitsPerEm;
}

/** Alto sobre y bajo la línea base, en fracción de eme (bajo, negativo). */
export function verticalMetrics(weight: Weight): {
  ascent: number;
  descent: number;
} {
  const m = metrics(weight);
  return {
    ascent: m.ascender / m.unitsPerEm,
    descent: m.descender / m.unitsPerEm,
  };
}

/** Ancho en píxeles de un renglón a `size` px. */
export function measureText(
  text: string,
  size: number,
  weight: Weight
): number {
  const m = metrics(weight);
  let units = 0;
  for (const ch of text) units += m.advance(ch.codePointAt(0) as number);
  return (units * size) / m.unitsPerEm;
}

// Margen para el ajuste entre letras, que no se suma aquí.
const SLACK = 0.97;

/** Si un renglón cabe entero en `maxWidth` px, contando el ajuste entre letras. */
export function fitsWidth(
  text: string,
  maxWidth: number,
  size: number,
  weight: Weight
): boolean {
  return measureText(text, size, weight) <= maxWidth * SLACK;
}

/**
 * Parte el texto en renglones que caben en `maxWidth` px, por palabras; una
 * palabra que no cabe sola se trocea. Respeta los saltos de línea y no deja
 * renglones vacíos. No corta nada: devuelve todos los renglones.
 */
export function wrapToWidth(
  text: string,
  maxWidth: number,
  size: number,
  weight: Weight
): string[] {
  const fits = (value: string) => fitsWidth(value, maxWidth, size, weight);
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    let current = '';
    for (const word of paragraph.split(' ').filter(Boolean)) {
      const joined = current ? `${current} ${word}` : word;
      if (fits(joined)) {
        current = joined;
        continue;
      }
      if (current) out.push(current);
      current = '';
      let rest = word;
      while (!fits(rest)) {
        const chars = Array.from(rest);
        let n = chars.length - 1;
        while (n > 1 && !fits(chars.slice(0, n).join(''))) n--;
        out.push(chars.slice(0, n).join(''));
        rest = chars.slice(n).join('');
      }
      current = rest;
    }
    if (current) out.push(current);
  }
  return out;
}
