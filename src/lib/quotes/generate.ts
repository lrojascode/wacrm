import sharp from 'sharp';

import { log } from '@/lib/observability/log';

import type { QuoteDocument } from './document';
import { MAX_IMAGE_BYTES, MAX_PDF_BYTES } from './limits';
import { pagesToPdf, type PdfPageImage } from './pdf';
import { renderQuotePages } from './render';
import { quoteTextLayer } from './text-layer';
import type { GeneratedFile } from './storage';

export class QuoteRenderError extends Error {
  constructor(
    readonly code: 'quote_render_failed' | 'quote_file_too_large',
    cause?: unknown
  ) {
    super(code, cause === undefined ? undefined : { cause });
    this.name = 'QuoteRenderError';
  }
}

const TIMEOUT_MS = 45_000;
const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

async function workPdf(doc: QuoteDocument): Promise<GeneratedFile> {
  const pngs = await renderQuotePages(doc);
  const texts = await quoteTextLayer(doc);
  const pages: PdfPageImage[] = [];
  // En serie: un búfer RGB de página son unos 6,5 MB.
  for (const png of pngs) {
    const { data, info } = await sharp(png)
      .flatten({ background: '#ffffff' })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 3) throw new QuoteRenderError('quote_render_failed');
    pages.push({
      rgb: data,
      width: info.width,
      height: info.height,
      texts: texts[pages.length],
    });
  }
  const bytes = pagesToPdf(pages, {
    title: 'Quote ' + doc.numberText.replace(/[^A-Za-z0-9-]/g, ''),
    createdAt: new Date(),
  });
  if (bytes.length > MAX_PDF_BYTES) {
    throw new QuoteRenderError('quote_file_too_large');
  }
  return {
    bytes,
    format: 'pdf',
    contentType: 'application/pdf',
    extension: 'pdf',
    pages: pages.length,
  };
}

async function work(doc: QuoteDocument): Promise<GeneratedFile> {
  if (doc.format === 'pdf') return workPdf(doc);
  const [png] = await renderQuotePages(doc);
  if (!png || !png.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new QuoteRenderError('quote_render_failed');
  }
  if (png.length <= MAX_IMAGE_BYTES) {
    return {
      bytes: png,
      format: 'image',
      contentType: 'image/png',
      extension: 'png',
      pages: 1,
    };
  }
  const jpeg = await sharp(png)
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 85, chromaSubsampling: '4:4:4' })
    .toBuffer();
  if (jpeg.length <= MAX_IMAGE_BYTES) {
    return {
      bytes: jpeg,
      format: 'image',
      contentType: 'image/jpeg',
      extension: 'jpg',
      pages: 1,
    };
  }
  throw new QuoteRenderError('quote_file_too_large');
}

async function guarded(doc: QuoteDocument): Promise<GeneratedFile> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new QuoteRenderError('quote_render_failed')),
      TIMEOUT_MS
    );
  });
  try {
    return await Promise.race([work(doc), timeout]);
  } catch (error) {
    if (error instanceof QuoteRenderError) throw error;
    // Sin el contenido del documento: ni nombres ni importes.
    log.error('quote.render_failed', { error });
    throw new QuoteRenderError('quote_render_failed', error);
  } finally {
    clearTimeout(timer);
  }
}

let tail: Promise<unknown> = Promise.resolve();

/** Genera el archivo del documento. De uno en uno por proceso. */
export function generateQuoteFile(doc: QuoteDocument): Promise<GeneratedFile> {
  const run = tail.then(() => guarded(doc));
  tail = run.catch(() => undefined);
  return run;
}
