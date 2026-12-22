import type { ReactElement } from 'react';
import satori from 'satori';

import type { QuoteDocument } from './document';
import type { PdfTextRun } from './pdf';
import { loadFonts, quotePages } from './render';
import { measureText, verticalMetrics, type TextWeight } from './text-width';

// Dónde queda cada texto de la página. Se calcula con el mismo motor que
// pinta la imagen (Satori), sin pintar nada, y sirve para poner en el PDF el
// texto seleccionable justo encima de lo pintado.

interface DetectedNode {
  left: number;
  top: number;
  width: number;
  height: number;
  props: { style?: Record<string, unknown> };
  textContent?: string;
}

function toRun(node: DetectedNode): PdfTextRun | null {
  const raw = node.textContent;
  if (!raw?.trim()) return null;
  const style = node.props.style ?? {};
  const size = typeof style.fontSize === 'number' ? style.fontSize : 16;
  const weight: TextWeight = Number(style.fontWeight) >= 600 ? 700 : 400;
  const text = style.textTransform === 'uppercase' ? raw.toUpperCase() : raw;
  const textWidth = measureText(text, size, weight);
  const free = node.width - textWidth;
  const x =
    style.justifyContent === 'flex-end'
      ? node.left + free
      : style.justifyContent === 'center'
        ? node.left + free / 2
        : node.left;
  // El renglón ocupa su alto de línea arriba de la caja (o centrado, si la
  // caja lo pide) y la letra va centrada dentro de ese alto, como en Satori.
  const { ascent, descent } = verticalMetrics(weight);
  const glyphs = (ascent - descent) * size;
  const line =
    typeof style.lineHeight === 'string' && style.lineHeight.endsWith('px')
      ? Number.parseFloat(style.lineHeight)
      : typeof style.lineHeight === 'number'
        ? style.lineHeight * size
        : glyphs;
  const lineTop =
    style.alignItems === 'center'
      ? node.top + (node.height - line) / 2
      : style.alignItems === 'flex-end'
        ? node.top + node.height - line
        : node.top;
  const y = lineTop + (line - glyphs) / 2 + ascent * size;
  return { text, x, y, size, weight };
}

/** Los renglones de texto de cada página, en píxeles de la página. */
export async function quoteTextLayer(
  doc: QuoteDocument
): Promise<PdfTextRun[][]> {
  const fonts = await loadFonts();
  const { elements, width, height } = quotePages(doc);
  const out: PdfTextRun[][] = [];
  for (const element of elements) {
    const runs: PdfTextRun[] = [];
    await satori(element as ReactElement, {
      width,
      height,
      fonts: fonts as Parameters<typeof satori>[1]['fonts'],
      embedFont: false,
      onNodeDetected: (node) => {
        const run = toRun(node as unknown as DetectedNode);
        if (run) runs.push(run);
      },
    });
    out.push(runs);
  }
  return out;
}
