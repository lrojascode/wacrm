/** El mismo bucket que los adjuntos del chat (migración 023). */
export const QUICK_REPLY_MEDIA_BUCKET = 'chat-media';

export type QuickReplyAttachmentKind = 'image' | 'video' | 'document';
export const ATTACHMENT_KINDS: readonly QuickReplyAttachmentKind[] = [
  'image',
  'video',
  'document',
];

/** Lo que aceptan a la vez WhatsApp y el bucket. Igual que PICKER_ACCEPT del compositor. */
export const ATTACHMENT_MIME: Record<
  QuickReplyAttachmentKind,
  readonly string[]
> = {
  image: ['image/png', 'image/jpeg', 'image/webp'],
  video: ['video/mp4', 'video/3gpp'],
  document: [
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain',
  ],
};

/** Igual que MEDIA_MAX_BYTES_BY_KIND de upload-media.ts; una prueba impide que se separen. */
export const ATTACHMENT_MAX_BYTES: Record<QuickReplyAttachmentKind, number> = {
  image: 5 * 1024 * 1024,
  video: 16 * 1024 * 1024,
  document: 16 * 1024 * 1024,
};

export const ATTACHMENT_FILENAME_MAX = 120;

const EXTENSION: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/3gpp': '3gp',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation':
    'pptx',
  'text/plain': 'txt',
};

export function attachmentKindForMime(
  mime: string
): QuickReplyAttachmentKind | null {
  return (
    ATTACHMENT_KINDS.find((kind) => ATTACHMENT_MIME[kind].includes(mime)) ??
    null
  );
}

/** Valor de `accept` para el selector de archivos de Ajustes. */
export const ATTACHMENT_ACCEPT = ATTACHMENT_KINDS.flatMap(
  (kind) => ATTACHMENT_MIME[kind]
).join(',');

/**
 * Nombre con el que se sube: la base original y la extensión que corresponde
 * al tipo. Así la ruta solo lleva caracteres que una URL no cambia.
 */
export function safeUploadName(originalName: string, mime: string): string {
  const base = originalName.replace(/\.[^.]+$/, '') || 'archivo';
  return `${base}.${EXTENSION[mime] ?? 'bin'}`;
}

/** `account-<empresa>/<nombre>`, un solo nombre y sin caracteres raros. */
export function isLibraryPath(
  path: unknown,
  accountId: string
): path is string {
  if (typeof path !== 'string') return false;
  const folder = `account-${accountId}/`;
  return (
    path.startsWith(folder) &&
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,149}$/.test(path.slice(folder.length))
  );
}

/** El nombre que verá quien lo reciba: sin rutas ni caracteres de control, máx. 120. */
export function cleanAttachmentFilename(name: unknown, path: string): string {
  const fallback = path.slice(path.lastIndexOf('/') + 1);
  if (typeof name !== 'string') return fallback;
  const clean = name
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .split(/[\\/]/)
    .pop()!
    .trim()
    .slice(0, ATTACHMENT_FILENAME_MAX);
  return clean || fallback;
}

export interface QuickReplyAttachment {
  path: string;
  kind: QuickReplyAttachmentKind;
  filename: string;
}

/** El adjunto de una fila, o null si no tiene o está incompleto. */
export function attachmentOf(qr: {
  kind: string;
  attachment_path?: string | null;
  attachment_kind?: string | null;
  attachment_filename?: string | null;
}): QuickReplyAttachment | null {
  if (qr.kind !== 'text' || !qr.attachment_path) return null;
  if (
    !(ATTACHMENT_KINDS as readonly string[]).includes(qr.attachment_kind ?? '')
  )
    return null;
  return {
    path: qr.attachment_path,
    kind: qr.attachment_kind as QuickReplyAttachmentKind,
    filename:
      qr.attachment_filename ||
      qr.attachment_path.slice(qr.attachment_path.lastIndexOf('/') + 1),
  };
}
