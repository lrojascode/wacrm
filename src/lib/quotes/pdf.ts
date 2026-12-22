import { deflateSync } from 'node:zlib';

import { PDF_PAGE_PT } from './limits';
import { advanceEm, type TextWeight } from './text-width';

/** Un renglón de texto de la página, en píxeles de la imagen. */
export interface PdfTextRun {
  text: string;
  /** Borde izquierdo del texto. */
  x: number;
  /** Línea base, desde arriba. */
  y: number;
  size: number;
  weight: TextWeight;
}

export interface PdfPageImage {
  rgb: Buffer;
  width: number;
  height: number;
  /** Texto que se copia y se busca: va encima de la imagen, sin pintarse. */
  texts?: PdfTextRun[];
}

// WinAnsiEncoding: Latin-1 más estos signos entre 0x80 y 0x9F.
const WIN_ANSI_EXTRA: Record<number, number> = {
  0x20ac: 0x80,
  0x201a: 0x82,
  0x0192: 0x83,
  0x201e: 0x84,
  0x2026: 0x85,
  0x2020: 0x86,
  0x2021: 0x87,
  0x02c6: 0x88,
  0x2030: 0x89,
  0x0160: 0x8a,
  0x2039: 0x8b,
  0x0152: 0x8c,
  0x017d: 0x8e,
  0x2018: 0x91,
  0x2019: 0x92,
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95,
  0x2013: 0x96,
  0x2014: 0x97,
  0x02dc: 0x98,
  0x2122: 0x99,
  0x0161: 0x9a,
  0x203a: 0x9b,
  0x0153: 0x9c,
  0x017e: 0x9e,
  0x0178: 0x9f,
};
const UNICODE_OF_CODE = new Map(
  Object.entries(WIN_ANSI_EXTRA).map(([cp, code]) => [code, Number(cp)])
);

function winAnsiCode(cp: number): number {
  if ((cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff)) return cp;
  return WIN_ANSI_EXTRA[cp] ?? 0x3f; // «?»
}

/** Cadena literal de PDF en WinAnsi, con ( ) y \ escapados. */
function pdfString(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = winAnsiCode(ch.codePointAt(0) as number);
    const c = String.fromCharCode(code);
    out += c === '(' || c === ')' || c === '\\' ? '\\' + c : c;
  }
  return `(${out})`;
}

/**
 * Fuente para la capa de texto: Helvetica no se incrusta ni se ve (modo 3),
 * pero lleva los anchos de Inter para que lo seleccionado coincida con lo
 * pintado en la imagen.
 */
function fontObject(weight: TextWeight): string {
  const widths: number[] = [];
  for (let code = 32; code <= 255; code++) {
    const cp = code <= 0x7e || code >= 0xa0 ? code : UNICODE_OF_CODE.get(code);
    widths.push(
      cp === undefined ? 0 : Math.round(advanceEm(cp, weight) * 1000)
    );
  }
  return (
    `<< /Type /Font /Subtype /Type1 /BaseFont /${weight === 700 ? 'Helvetica-Bold' : 'Helvetica'} ` +
    `/Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 255 /Widths [${widths.join(' ')}] >>`
  );
}

const num = (n: number) => String(Math.round(n * 100) / 100);

function textContent(page: PdfPageImage): string {
  const k = PAGE_W / page.width;
  return (page.texts ?? [])
    .filter((run) => run.text.trim())
    .map(
      (run) =>
        `BT 3 Tr /${run.weight === 700 ? 'F2' : 'F1'} ${num(run.size * k)} Tf ` +
        `1 0 0 1 ${num(run.x * k)} ${num(PAGE_H - run.y * k)} Tm ${pdfString(run.text)} Tj ET`
    )
    .join('\n');
}

const PAGE_W = PDF_PAGE_PT.width;
const PAGE_H = PDF_PAGE_PT.height;

/** PDF 1.4 con una imagen a página completa (A4 vertical) por elemento. */
export function pagesToPdf(
  pages: PdfPageImage[],
  meta: { title: string; createdAt: Date }
): Buffer {
  if (pages.length === 0) throw new Error('pagesToPdf: sin páginas');
  const chunks: Buffer[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (part: Buffer | string) => {
    const bytes = typeof part === 'string' ? Buffer.from(part, 'latin1') : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, parts: (Buffer | string)[]) => {
    offsets[id] = length;
    push(`${id} 0 obj\n`);
    parts.forEach(push);
    push('\nendobj\n');
  };
  const pageId = (i: number) => 3 + i * 3;
  const imageId = (i: number) => 4 + i * 3;
  const contentId = (i: number) => 5 + i * 3;
  const infoId = 3 + pages.length * 3;
  const regularId = infoId + 1;
  const boldId = infoId + 2;

  push('%PDF-1.4\n');
  push(Buffer.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // marca de archivo binario
  object(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
  object(2, [
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages
      .map((_, i) => `${pageId(i)} 0 R`)
      .join(' ')}] >>`,
  ]);
  pages.forEach((page, i) => {
    if (page.rgb.length !== page.width * page.height * 3) {
      throw new Error('pagesToPdf: píxeles incompletos');
    }
    const data = deflateSync(page.rgb, { level: 9 });
    const texts = textContent(page);
    const content =
      `q ${PAGE_W} 0 0 ${PAGE_H} 0 0 cm /Im0 Do Q` +
      (texts ? `\n${texts}` : '');
    object(pageId(i), [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
        `/Resources << /XObject << /Im0 ${imageId(i)} 0 R >> ` +
        `/Font << /F1 ${regularId} 0 R /F2 ${boldId} 0 R >> >> /Contents ${contentId(i)} 0 R >>`,
    ]);
    object(imageId(i), [
      `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.length} >>\nstream\n`,
      data,
      '\nendstream',
    ]);
    object(contentId(i), [
      `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    ]);
  });
  const title = meta.title.replace(/[^A-Za-z0-9 .-]/g, '');
  const stamp = meta.createdAt.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  object(infoId, [
    `<< /Title (${title}) /Producer (CRM) /CreationDate (D:${stamp}Z) >>`,
  ]);

  object(regularId, [fontObject(400)]);
  object(boldId, [fontObject(700)]);

  const xref = length;
  const total = boldId + 1;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let id = 1; id < total; id++) {
    push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  push(
    `trailer\n<< /Size ${total} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  );
  return Buffer.concat(chunks);
}
