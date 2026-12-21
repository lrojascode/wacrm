import { deflateSync } from 'node:zlib';

import { PDF_PAGE_PT } from './limits';

export interface PdfPageImage {
  rgb: Buffer;
  width: number;
  height: number;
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
    const content = `q ${PAGE_W} 0 0 ${PAGE_H} 0 0 cm /Im0 Do Q`;
    object(pageId(i), [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
        `/Resources << /XObject << /Im0 ${imageId(i)} 0 R >> >> /Contents ${contentId(i)} 0 R >>`,
    ]);
    object(imageId(i), [
      `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.length} >>\nstream\n`,
      data,
      '\nendstream',
    ]);
    object(contentId(i), [
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ]);
  });
  const title = meta.title.replace(/[^A-Za-z0-9 .-]/g, '');
  const stamp = meta.createdAt.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  object(infoId, [
    `<< /Title (${title}) /Producer (CRM) /CreationDate (D:${stamp}Z) >>`,
  ]);

  const xref = length;
  const total = infoId + 1;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let id = 1; id < total; id++) {
    push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  push(
    `trailer\n<< /Size ${total} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  );
  return Buffer.concat(chunks);
}
