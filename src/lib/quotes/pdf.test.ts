import { describe, expect, test } from 'vitest';

import { pagesToPdf } from './pdf';
import { measureText } from './text-width';

const page = (width = 4, height = 4, fill = 200) => ({
  rgb: Buffer.alloc(width * height * 3, fill),
  width,
  height,
});

const meta = {
  title: 'Quote 0042',
  createdAt: new Date('2026-12-26T10:15:00Z'),
};

async function open(bytes: Buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjs.getDocument({ data: new Uint8Array(bytes), useWasm: false })
    .promise;
}

describe('pagesToPdf', () => {
  test('es un PDF que un lector abre', async () => {
    const bytes = pagesToPdf([page(), page(4, 4, 30)], meta);
    expect(bytes.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
    expect(bytes.subarray(-6).toString('latin1')).toBe('%%EOF\n');
    const pdf = await open(bytes);
    expect(pdf.numPages).toBe(2);
    const view = (await pdf.getPage(1)).getViewport({ scale: 1 });
    expect(Math.abs(view.width - 595.28)).toBeLessThan(0.01);
    expect(Math.abs(view.height - 841.89)).toBeLessThan(0.01);
  });

  test('la tabla de referencias apunta a cada objeto', () => {
    const bytes = pagesToPdf([page(), page()], meta);
    const text = bytes.toString('latin1');
    const start = Number(/startxref\n(\d+)\n/.exec(text)?.[1]);
    expect(text.slice(start, start + 4)).toBe('xref');
    const head = /^xref\n0 (\d+)\n/.exec(text.slice(start));
    const total = Number(head?.[1]);
    expect(total).toBeGreaterThan(3);
    const table = text.slice(start + (head?.[0].length ?? 0));
    const entries = table.split('\n').slice(0, total);
    expect(entries[0]).toBe('0000000000 65535 f ');
    for (let n = 1; n < total; n++) {
      const entry = `${entries[n]}\n`;
      expect(entry).toMatch(/^\d{10} 00000 n \n$/);
      expect(entry.length).toBe(20);
      const offset = Number(entries[n].slice(0, 10));
      expect(text.slice(offset, offset + `${n} 0 obj`.length)).toBe(
        `${n} 0 obj`
      );
    }
  });

  test('rechaza un búfer que no cuadra con su tamaño', () => {
    expect(() =>
      pagesToPdf([{ rgb: Buffer.alloc(47), width: 4, height: 4 }], meta)
    ).toThrow();
  });

  test('rechaza cero páginas', () => {
    expect(() => pagesToPdf([], meta)).toThrow();
  });

  test('el título no lleva paréntesis', () => {
    const bytes = pagesToPdf([page()], { ...meta, title: 'Quote (1)' });
    expect(bytes.toString('latin1')).toContain('/Title (Quote 1)');
  });
});

describe('capa de texto', () => {
  const big = () => page(1240, 1754, 255);
  const textOf = async (bytes: Buffer) => {
    const pdf = await open(bytes);
    const content = await (await pdf.getPage(1)).getTextContent();
    return content.items.filter((item) => 'str' in item && item.str.trim());
  };

  test('el texto de la página se puede copiar y está donde se dibujó', async () => {
    const bytes = pagesToPdf(
      [
        {
          ...big(),
          texts: [
            {
              text: 'CCI: 000-111-0000222333-44',
              x: 100,
              y: 200,
              size: 20,
              weight: 700,
            },
            { text: 'Niño — 10 €', x: 0, y: 50, size: 15, weight: 400 },
          ],
        },
      ],
      meta
    );
    const items = await textOf(bytes);
    const strs = items.map((i) => ('str' in i ? i.str : ''));
    expect(strs).toEqual(['CCI: 000-111-0000222333-44', 'Niño — 10 €']);
    const first = items[0] as { transform: number[]; width: number };
    const pt = 595.28 / 1240;
    expect(first.transform[4]).toBeCloseTo(100 * pt, 1);
    expect(first.transform[5]).toBeCloseTo(841.89 - 200 * pt, 1);
    // Las letras miden lo que miden en Inter: la selección cubre lo pintado.
    expect(first.width / pt).toBeCloseTo(
      measureText('CCI: 000-111-0000222333-44', 20, 700),
      0
    );
  });

  test('el texto no se pinta: la página se ve igual que la imagen', () => {
    const bytes = pagesToPdf(
      [
        {
          ...big(),
          texts: [{ text: 'Hola', x: 1, y: 1, size: 12, weight: 400 }],
        },
      ],
      meta
    );
    expect(bytes.toString('latin1')).toContain(' 3 Tr ');
  });

  test('un carácter que la tabla no tiene sale como «?» sin romper el PDF', async () => {
    const bytes = pagesToPdf(
      [
        {
          ...big(),
          texts: [
            { text: 'Polo 한 (M) \\ x', x: 1, y: 30, size: 12, weight: 400 },
          ],
        },
      ],
      meta
    );
    const strs = (await textOf(bytes)).map((i) => ('str' in i ? i.str : ''));
    expect(strs).toEqual(['Polo ? (M) \\ x']);
  });
});
