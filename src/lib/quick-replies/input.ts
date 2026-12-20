import { unknownVariables } from './variables';
import { validateInteractivePayload } from '@/lib/whatsapp/interactive';
import type { Json, TablesInsert } from '@/types/database';
import { isValidShortcut, normalizeShortcut } from './shortcut';

export const QUICK_REPLY_LIMITS = {
  title: 100,
  text: 4096,
  /** WhatsApp's limit for the caption of a file. */
  caption: 1024,
  perAccount: 300,
} as const;

type QuickReplyErrorCode =
  | 'invalid_json'
  | 'title_required'
  | 'title_too_long'
  | 'invalid_kind'
  | 'text_required'
  | 'text_too_long'
  | 'invalid_shortcut'
  | 'invalid_interactive'
  | 'unknown_variable'
  | 'invalid_attachment'
  | 'attachment_not_found'
  | 'attachment_type'
  | 'attachment_too_large'
  | 'caption_too_long';

export interface QuickReplyInputError {
  ok: false;
  code: QuickReplyErrorCode;
  error: string;
  variables?: string[];
}

type QuickReplyRow = Pick<
  TablesInsert<'quick_replies'>,
  'title' | 'content_text' | 'interactive_payload'
> & {
  shortcut: string | null;
  kind: 'text' | 'interactive';
};

function invalid(
  code: QuickReplyErrorCode,
  error: string
): QuickReplyInputError {
  return { ok: false, code, error };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseShortcut(value: unknown) {
  if (value == null || (typeof value === 'string' && !value.trim()))
    return null;
  if (typeof value === 'string') {
    const shortcut = normalizeShortcut(value);
    if (isValidShortcut(shortcut)) return shortcut;
  }
  return invalid('invalid_shortcut', 'shortcut is invalid');
}

/** Type, length and variables. Whether it may be empty is up to `checkFinalState`. */
function parseText(value: unknown, required: boolean) {
  if (value === null && !required) return null;
  if (value === undefined && required) return '';
  if (typeof value !== 'string') {
    return invalid(
      'text_required',
      'content_text is required for text quick replies'
    );
  }
  if (value.length > QUICK_REPLY_LIMITS.text) {
    return invalid('text_too_long', 'content_text is too long');
  }
  const variables = unknownVariables(value);
  if (variables.length)
    return {
      ...invalid('unknown_variable', 'content_text has unknown variables'),
      variables,
    };
  return value;
}

function parseContent(
  kind: QuickReplyRow['kind'],
  body: Record<string, unknown>
) {
  if (kind === 'interactive') {
    if (isObject(body.attachment))
      return invalid('invalid_attachment', 'interactive replies take no file');
    const result = validateInteractivePayload(body.interactive_payload);
    return result.ok
      ? {
          ok: true as const,
          content_text: null,
          interactive_payload: body.interactive_payload as Json,
        }
      : invalid('invalid_interactive', result.error);
  }
  const text = parseText(body.content_text, true);
  if (text !== null && typeof text !== 'string') return text;
  return { ok: true as const, content_text: text, interactive_payload: null };
}

export function parseQuickReplyCreate(
  body: unknown
): { ok: true; row: QuickReplyRow } | QuickReplyInputError {
  if (!isObject(body)) return invalid('invalid_json', 'Invalid JSON');

  const shortcut = parseShortcut(body.shortcut);
  if (shortcut !== null && typeof shortcut !== 'string') return shortcut;

  const title =
    (typeof body.title === 'string' ? body.title.trim() : '') || shortcut;
  if (!title) return invalid('title_required', 'title is required');
  if (title.length > QUICK_REPLY_LIMITS.title)
    return invalid('title_too_long', 'title is too long');

  const kind = body.kind === 'interactive' ? 'interactive' : 'text';
  const content = parseContent(kind, body);
  if (!content.ok) return content;
  const { content_text, interactive_payload } = content;
  return {
    ok: true,
    row: { title, shortcut, kind, content_text, interactive_payload },
  };
}

export function parseQuickReplyPatch(
  body: unknown
): { ok: true; update: Partial<QuickReplyRow> } | QuickReplyInputError {
  if (!isObject(body)) return invalid('invalid_json', 'Invalid JSON');

  const update: Partial<QuickReplyRow> = {};
  if (typeof body.title === 'string') {
    const title = body.title.trim();
    if (!title) return invalid('title_required', 'title cannot be empty');
    if (title.length > QUICK_REPLY_LIMITS.title)
      return invalid('title_too_long', 'title is too long');
    update.title = title;
  }
  if ('shortcut' in body) {
    const shortcut = parseShortcut(body.shortcut);
    if (shortcut !== null && typeof shortcut !== 'string') return shortcut;
    update.shortcut = shortcut;
  }
  if ('kind' in body) {
    if (body.kind !== 'text' && body.kind !== 'interactive') {
      return invalid('invalid_kind', 'kind must be "text" or "interactive"');
    }
    const content = parseContent(body.kind, body);
    if (!content.ok) return content;
    const { content_text, interactive_payload } = content;
    return {
      ok: true,
      update: { ...update, kind: body.kind, content_text, interactive_payload },
    };
  }
  if ('content_text' in body) {
    const text = parseText(body.content_text, false);
    if (text !== null && typeof text !== 'string') return text;
    update.content_text = text;
  }
  if ('interactive_payload' in body) {
    if (body.interactive_payload != null) {
      const result = validateInteractivePayload(body.interactive_payload);
      if (!result.ok) return invalid('invalid_interactive', result.error);
    }
    update.interactive_payload = (body.interactive_payload ?? null) as Json;
  }
  return { ok: true, update };
}

/** What the row must meet as it will be saved, whatever the request changed. */
export function checkFinalState(state: {
  kind: 'text' | 'interactive';
  text: string | null;
  hasAttachment: boolean;
}): QuickReplyInputError | null {
  if (state.kind === 'interactive') return null;
  const text = state.text ?? '';
  if (state.hasAttachment && text.length > QUICK_REPLY_LIMITS.caption)
    return invalid('caption_too_long', 'caption exceeds 1024 characters');
  if (!state.hasAttachment && !text.trim())
    return invalid(
      'text_required',
      'content_text is required for text quick replies'
    );
  return null;
}
