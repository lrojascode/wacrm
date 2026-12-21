import { randomBytes } from 'node:crypto';

import sharp from 'sharp';

import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';

import { quoteNumberLabel } from './status';
import type { Quote, QuoteFormat } from './types';

export const QUOTE_BUCKET = 'chat-media';
const BRAND_BUCKET = 'brand-assets';
const MAX_LOGO_BYTES = 5 * 1024 * 1024;

export interface GeneratedFile {
  bytes: Buffer;
  format: QuoteFormat;
  contentType: 'image/png' | 'image/jpeg' | 'application/pdf';
  extension: 'png' | 'jpg' | 'pdf';
  pages: number;
}

/** account-<cuenta>/<marca de tiempo>-quote-<número>-<16 hex aleatorios>.<ext>: dos segmentos, sin subcarpeta. */
export function quoteObjectPath(
  accountId: string,
  number: number,
  extension: string,
  now: number = Date.now(),
  random: string = randomBytes(8).toString('hex')
): string {
  return `account-${accountId}/${now}-quote-${number}-${random}.${extension}`;
}

export async function uploadQuoteFile(
  accountId: string,
  quote: Pick<Quote, 'number'>,
  file: GeneratedFile
): Promise<string> {
  const path = quoteObjectPath(accountId, quote.number ?? 0, file.extension);
  const { error } = await supabaseAdmin()
    .storage.from(QUOTE_BUCKET)
    .upload(path, file.bytes, {
      contentType: file.contentType,
      cacheControl: '3600',
      upsert: false,
    });
  if (error) throw error;
  return path;
}

/** Nunca lanza: un archivo que no se pudo retirar es un huérfano de pocos KB. */
export async function removeQuoteFile(path: string): Promise<void> {
  try {
    const { error } = await supabaseAdmin()
      .storage.from(QUOTE_BUCKET)
      .remove([path]);
    if (error) log.warn('quote.file_not_removed', { error });
  } catch (error) {
    log.warn('quote.file_not_removed', { error });
  }
}

export function publicQuoteUrl(path: string): string {
  return supabaseAdmin().storage.from(QUOTE_BUCKET).getPublicUrl(path).data
    .publicUrl;
}

/** Logotipo como data URI PNG de 320×140 como máximo. null si no hay, no es del bucket de marca o falla. */
export async function loadLogo(
  accountId: string,
  logoUrl: string | null
): Promise<{ dataUri: string; width: number; height: number } | null> {
  const prefix = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/${BRAND_BUCKET}/`;
  if (!logoUrl || !logoUrl.startsWith(prefix)) return null;
  try {
    // Nunca `fetch(logoUrl)`: el servidor no pide URLs que vienen de un dato.
    const name = decodeURIComponent(logoUrl.slice(prefix.length).split('?')[0]);
    const { data, error } = await supabaseAdmin()
      .storage.from(BRAND_BUCKET)
      .download(name);
    if (error || !data) throw error ?? new Error('sin datos');
    if (data.size > MAX_LOGO_BYTES) return null;
    const { data: png, info } = await sharp(
      Buffer.from(await data.arrayBuffer())
    )
      .rotate()
      .resize({
        width: 320,
        height: 140,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .png()
      .toBuffer({ resolveWithObject: true });
    return {
      dataUri: `data:image/png;base64,${png.toString('base64')}`,
      width: info.width,
      height: info.height,
    };
  } catch (error) {
    log.warn('quote.logo_skipped', { accountId, error });
    return null;
  }
}

const BASE_NAME: Record<string, string> = {
  es: 'Cotizacion',
  en: 'Quote',
  ko: 'Quote',
};

/** "Cotizacion-0042.pdf": lo que el cliente ve como nombre del documento. */
export function quoteFilename(
  quote: Pick<Quote, 'number' | 'doc_settings' | 'file_format' | 'file_path'>
): string {
  const base = BASE_NAME[quote.doc_settings?.locale ?? 'en'] ?? 'Quote';
  const extension =
    quote.file_format === 'pdf'
      ? 'pdf'
      : (quote.file_path?.split('.').pop() ?? 'png');
  const label = quoteNumberLabel(quote);
  return `${base}${label ? `-${label}` : ''}.${extension}`.replace(
    /[^A-Za-z0-9._-]/g,
    ''
  );
}
