import { readFileSync } from 'node:fs';

/** Puntos de código que declara la tabla cmap de una tipografía TrueType (formatos 4 y 12). */
export function fontCodePoints(path: string): Set<number> {
  const buf = readFileSync(path);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tables = view.getUint16(4);
  let cmap = -1;
  for (let i = 0; i < tables; i++) {
    const rec = 12 + i * 16;
    if (buf.toString('latin1', rec, rec + 4) === 'cmap')
      cmap = view.getUint32(rec + 8);
  }
  if (cmap < 0) throw new Error('sin tabla cmap');
  const points = new Set<number>();
  const subtables = view.getUint16(cmap + 2);
  for (let i = 0; i < subtables; i++) {
    const at = cmap + view.getUint32(cmap + 4 + i * 8 + 4);
    const format = view.getUint16(at);
    if (format === 4) {
      const segs = view.getUint16(at + 6) / 2;
      const ends = at + 14;
      const starts = ends + segs * 2 + 2;
      for (let s = 0; s < segs; s++) {
        const end = view.getUint16(ends + s * 2);
        for (let cp = view.getUint16(starts + s * 2); cp <= end; cp++) {
          if (cp !== 0xffff) points.add(cp);
        }
      }
    } else if (format === 12) {
      const groups = view.getUint32(at + 12);
      for (let g = 0; g < groups; g++) {
        const rec = at + 16 + g * 12;
        const end = view.getUint32(rec + 4);
        for (let cp = view.getUint32(rec); cp <= end; cp++) points.add(cp);
      }
    }
  }
  return points;
}
