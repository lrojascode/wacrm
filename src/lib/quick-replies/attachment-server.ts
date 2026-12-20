import { enqueue } from '@/lib/jobs';
import { log } from '@/lib/observability/log';
import { DELETE_MEDIA_JOB } from '@/lib/storage/delete-media';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  ATTACHMENT_KINDS,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MIME,
  QUICK_REPLY_MEDIA_BUCKET,
  cleanAttachmentFilename,
  isLibraryPath,
  type QuickReplyAttachmentKind,
} from './attachment';
import type { QuickReplyInputError } from './input';

export interface AttachmentColumns {
  attachment_path: string | null;
  attachment_kind: QuickReplyAttachmentKind | null;
  attachment_filename: string | null;
  attachment_mime: string | null;
  attachment_size: number | null;
}

export const NO_ATTACHMENT: AttachmentColumns = {
  attachment_path: null,
  attachment_kind: null,
  attachment_filename: null,
  attachment_mime: null,
  attachment_size: null,
};

const failure = (
  code: QuickReplyInputError['code'],
  error: string
): QuickReplyInputError => ({ ok: false, code, error });

/** Size and type of the object as Storage has it; null when it does not exist. */
export async function readLibraryObject(
  path: string
): Promise<{ size: number; mime: string } | null> {
  const { data, error } = await supabaseAdmin()
    .storage.from(QUICK_REPLY_MEDIA_BUCKET)
    .info(path);
  if (error || !data) return null;
  const metadata = (data.metadata ?? {}) as Partial<{
    size: number;
    mimetype: string;
  }>;
  const size =
    typeof data.size === 'number' ? data.size : Number(metadata.size);
  const mime = data.contentType ?? metadata.mimetype;
  if (!Number.isFinite(size) || size <= 0 || typeof mime !== 'string')
    return null;
  return { size, mime: mime.split(';')[0].trim().toLowerCase() };
}

/** Checks what the form sends against what Storage really holds. */
export async function resolveAttachment(
  input: unknown,
  accountId: string
): Promise<{ ok: true; columns: AttachmentColumns } | QuickReplyInputError> {
  if (input === null) return { ok: true, columns: NO_ATTACHMENT };
  const value =
    typeof input === 'object' && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : null;
  const kind = value?.kind as QuickReplyAttachmentKind | undefined;
  // The path must sit in the caller's own folder: this is the account check.
  if (
    !value ||
    !kind ||
    !ATTACHMENT_KINDS.includes(kind) ||
    !isLibraryPath(value.path, accountId)
  )
    return failure('invalid_attachment', 'attachment is invalid');
  const path = value.path;
  const object = await readLibraryObject(path);
  if (!object)
    return failure('attachment_not_found', 'attachment does not exist');
  if (!ATTACHMENT_MIME[kind].includes(object.mime))
    return failure('attachment_type', 'attachment type is not allowed');
  if (object.size > ATTACHMENT_MAX_BYTES[kind])
    return failure('attachment_too_large', 'attachment is too large');
  return {
    ok: true,
    columns: {
      attachment_path: path,
      attachment_kind: kind,
      attachment_filename: cleanAttachmentFilename(value.filename, path),
      attachment_mime: object.mime,
      attachment_size: object.size,
    },
  };
}

/**
 * Writes the file down to be deleted if nothing uses it any more. The job asks
 * `unused_chat_media` when it runs, so a file already sent stays. Never throws.
 */
export async function releaseLibraryFile(
  accountId: string,
  path: string
): Promise<boolean> {
  try {
    await enqueue(DELETE_MEDIA_JOB, accountId, { paths: [path] });
    return true;
  } catch (error) {
    log.error('quick_reply.file_not_released', { error });
    return false;
  }
}
