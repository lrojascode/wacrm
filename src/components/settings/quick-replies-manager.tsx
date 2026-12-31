'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FileText,
  Loader2,
  MessageSquare,
  Paperclip,
  Pencil,
  Plus,
  Trash2,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { IconButton } from '@/components/ui/icon-button';
import { statusErrorKey } from '@/lib/i18n/errors';
import { QuickReplyVariableEditor } from './quick-reply-variable-editor';
import { unknownVariables } from '@/lib/quick-replies/variables';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SettingsPanelHead } from './settings-panel-head';
import {
  InteractiveBuilder,
  blankButtonsPayload,
} from '@/components/interactive/interactive-builder';
import {
  interactivePayloadPreviewText,
  type InteractiveMessagePayload,
} from '@/lib/whatsapp/interactive';
import { invalidateQuickReplies } from '@/lib/quick-replies/store';
import { useCan } from '@/hooks/use-can';
import { QUICK_REPLY_LIMITS } from '@/lib/quick-replies/input';
import {
  normalizeShortcut,
  shortcutWhileTyping,
} from '@/lib/quick-replies/shortcut';
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_FILENAME_MAX,
  ATTACHMENT_MAX_BYTES,
  QUICK_REPLY_MEDIA_BUCKET,
  attachmentKindForMime,
  attachmentOf,
  safeUploadName,
  type QuickReplyAttachmentKind,
} from '@/lib/quick-replies/attachment';
import { shrinkImage } from '@/lib/media/shrink-image';
import { mediaSrc } from '@/lib/storage/media-ref';
import {
  deleteAccountMedia,
  libraryMediaUrl,
  uploadAccountMedia,
} from '@/lib/storage/upload-media';
import type { QuickReply, QuickReplyKind } from '@/types';

interface DraftAttachment {
  path: string;
  kind: QuickReplyAttachmentKind;
  filename: string;
  size: number;
  /** Uploaded in this dialog and not saved yet: discarding it deletes it. */
  staged: boolean;
}

interface DraftState {
  id?: string;
  title: string;
  shortcut: string;
  kind: QuickReplyKind;
  content_text: string;
  interactive_payload: InteractiveMessagePayload;
  attachment: DraftAttachment | null;
}

function emptyDraft(): DraftState {
  return {
    title: '',
    shortcut: '',
    kind: 'text',
    content_text: '',
    interactive_payload: blankButtonsPayload(),
    attachment: null,
  };
}

const megabytes = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);

export function QuickRepliesManager() {
  const canManage = useCan('send-messages');
  const [shortcutError, setShortcutError] = useState<string | null>(null);
  const t = useTranslations('Settings.quickReplies');
  const tErrors = useTranslations('Ui.errors');
  const [items, setItems] = useState<QuickReply[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  /** Files uploaded in the open dialog and not saved: the browser deletes them. */
  const stagedPaths = useRef(new Set<string>());
  const draftRef = useRef<DraftState | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  const discard = useCallback((path: string) => {
    stagedPaths.current.delete(path);
    void deleteAccountMedia(QUICK_REPLY_MEDIA_BUCKET, path).catch(() => {});
  }, []);
  const discardStaged = useCallback(() => {
    for (const path of [...stagedPaths.current]) discard(path);
  }, [discard]);
  const closeDialog = useCallback(() => {
    discardStaged();
    draftRef.current = null;
    setDraft(null);
  }, [discardStaged]);
  useEffect(() => discardStaged, [discardStaged]);

  const setAttachment = (attachment: DraftAttachment | null) =>
    setDraft((current) => (current ? { ...current, attachment } : current));

  async function pickFile(file: File) {
    const kind = attachmentKindForMime(file.type);
    if (!kind) {
      toast.error(t('attachmentTypeNotAllowed'));
      return;
    }
    const max = ATTACHMENT_MAX_BYTES[kind];
    const ready =
      kind === 'image' && file.size > max ? await shrinkImage(file, max) : file;
    if (ready.size > max) {
      toast.error(
        t('attachmentTooLarge', {
          size: megabytes(ready.size),
          max: Math.round(max / 1024 / 1024),
        })
      );
      return;
    }
    setUploading(true);
    let path: string;
    try {
      const upload = new File([ready], safeUploadName(file.name, ready.type), {
        type: ready.type,
      });
      ({ path } = await uploadAccountMedia(QUICK_REPLY_MEDIA_BUCKET, upload));
    } catch {
      toast.error(t('attachmentUploadFailed'));
      return;
    } finally {
      setUploading(false);
    }
    const current = draftRef.current;
    // The dialog closed while it was uploading.
    if (!current) {
      void deleteAccountMedia(QUICK_REPLY_MEDIA_BUCKET, path).catch(() => {});
      return;
    }
    stagedPaths.current.add(path);
    // A saved file is left alone: the server lets it go when this is saved.
    if (current.attachment?.staged) discard(current.attachment.path);
    const attachment = {
      path,
      kind,
      filename: file.name.slice(0, ATTACHMENT_FILENAME_MAX),
      size: ready.size,
      staged: true,
    };
    draftRef.current = { ...current, attachment };
    setAttachment(attachment);
  }

  function removeAttachment() {
    const current = draftRef.current?.attachment;
    if (current?.staged) discard(current.path);
    if (draftRef.current)
      draftRef.current = { ...draftRef.current, attachment: null };
    setAttachment(null);
  }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/quick-replies', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setItems((data.quick_replies as QuickReply[]) ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setShortcutError(null);
    setDraft(emptyDraft());
  };
  const openEdit = (qr: QuickReply) => {
    setShortcutError(null);
    setDraft({
      id: qr.id,
      title: qr.title,
      shortcut: qr.shortcut ?? '',
      kind: qr.kind,
      content_text: qr.content_text ?? '',
      interactive_payload: qr.interactive_payload ?? blankButtonsPayload(),
      attachment: (() => {
        const saved = attachmentOf(qr);
        return saved
          ? { ...saved, size: qr.attachment_size ?? 0, staged: false }
          : null;
      })(),
    });
  };

  async function save() {
    if (!draft) return;
    const shortcut = normalizeShortcut(draft.shortcut) || null;
    const title = draft.title.trim() || shortcut;
    const { title: maxTitle, text: maxText, perAccount } = QUICK_REPLY_LIMITS;
    if (!title) {
      toast.error(t('shortcutOrNameRequired'));
      return;
    }
    if (title.length > maxTitle) {
      toast.error(t('nameTooLong', { max: maxTitle }));
      return;
    }
    const { caption: maxCaption } = QUICK_REPLY_LIMITS;
    const file = draft.kind === 'text' ? draft.attachment : null;
    if (draft.kind === 'text' && !file && !draft.content_text.trim()) {
      toast.error(t('textOrAttachmentRequired'));
      return;
    }
    if (file && draft.content_text.length > maxCaption) {
      toast.error(t('captionTooLong', { max: maxCaption }));
      return;
    }
    if (draft.kind === 'text' && draft.content_text.length > maxText) {
      toast.error(t('textTooLong', { max: maxText }));
      return;
    }
    if (draft.kind === 'text' && unknownVariables(draft.content_text).length)
      return;
    const payload =
      draft.kind === 'interactive'
        ? {
            title,
            shortcut,
            kind: 'interactive',
            interactive_payload: draft.interactive_payload,
          }
        : {
            title,
            shortcut,
            kind: 'text',
            content_text: draft.content_text,
            ...((draft.id || file) && {
              attachment: file
                ? { path: file.path, kind: file.kind, filename: file.filename }
                : null,
            }),
          };

    setSaving(true);
    try {
      const res = await fetch(
        draft.id ? `/api/quick-replies/${draft.id}` : '/api/quick-replies',
        {
          method: draft.id ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      if (!res.ok) {
        const result = await res.json().catch(() => null);
        switch (result?.code) {
          case 'shortcut_taken':
            setShortcutError(t('shortcutTaken'));
            break;
          case 'invalid_shortcut':
            setShortcutError(t('shortcutInvalid'));
            break;
          case 'quick_reply_limit':
            toast.error(t('limitReached', { max: perAccount }));
            break;
          case 'title_too_long':
            toast.error(t('nameTooLong', { max: maxTitle }));
            break;
          case 'unknown_variable':
            toast.error(
              t('unknownVariables', {
                list: (result.variables ?? []).join(', '),
              })
            );
            break;
          case 'text_too_long':
            toast.error(t('textTooLong', { max: maxText }));
            break;
          case 'text_required':
            toast.error(t('textOrAttachmentRequired'));
            break;
          case 'caption_too_long':
            toast.error(t('captionTooLong', { max: maxCaption }));
            break;
          case 'attachment_not_found':
            toast.error(t('attachmentMissing'));
            if (file) removeAttachment();
            break;
          case 'attachment_type':
            toast.error(t('attachmentTypeNotAllowed'));
            break;
          case 'attachment_too_large':
            toast.error(
              t('attachmentTooLarge', {
                size: megabytes(file?.size ?? 0),
                max: Math.round(
                  ATTACHMENT_MAX_BYTES[file?.kind ?? 'document'] / 1024 / 1024
                ),
              })
            );
            break;
          case 'invalid_attachment':
            toast.error(t('attachmentUploadFailed'));
            break;
          default:
            toast.error(tErrors(statusErrorKey(res.status)));
        }
        return;
      }
      toast.success(draft.id ? t('updated') : t('created'));
      if (file) stagedPaths.current.delete(file.path);
      closeDialog();
      invalidateQuickReplies();
      await load();
    } catch {
      toast.error(tErrors('network'));
    } finally {
      setSaving(false);
    }
  }

  const remove = useCallback(
    async (id: string) => {
      if (!window.confirm(t('deleteConfirm'))) return;
      const res = await fetch(`/api/quick-replies/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        toast.error(tErrors(statusErrorKey(res.status)));
        return;
      }
      invalidateQuickReplies();
      await load();
    },
    [load, t, tErrors]
  );

  return (
    <div>
      <SettingsPanelHead
        title={t('title')}
        description={t('description')}
        action={
          canManage && (
            <Button onClick={openCreate}>
              <Plus className="mr-1 h-4 w-4" />
              {t('new')}
            </Button>
          )
        }
      />

      {loading ? (
        <div className="flex justify-center py-10">
          <Loader2 className="text-muted-foreground h-5 w-5 animate-spin" />
        </div>
      ) : items.length === 0 ? (
        <p className="border-border text-muted-foreground rounded-lg border border-dashed py-10 text-center text-sm">
          {t('empty')}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((qr) => (
            <li
              key={qr.id}
              className="border-border bg-card flex items-start gap-3 rounded-lg border p-3"
            >
              {qr.kind === 'interactive' ? (
                <Zap className="text-primary mt-0.5 h-4 w-4 shrink-0" />
              ) : attachmentOf(qr) ? (
                <Paperclip className="text-muted-foreground mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <MessageSquare className="text-muted-foreground mt-0.5 h-4 w-4 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {qr.shortcut ? (
                    <span className="text-primary font-mono text-xs">
                      /{qr.shortcut}
                    </span>
                  ) : (
                    <span className="border-border text-muted-foreground rounded border border-dashed px-1 text-xs">
                      {t('noShortcut')}
                    </span>
                  )}
                  {qr.title !== qr.shortcut && (
                    <p className="text-foreground truncate text-sm font-medium">
                      {qr.title}
                    </p>
                  )}
                </div>
                <p className="text-muted-foreground truncate text-xs">
                  {qr.kind === 'interactive' && qr.interactive_payload
                    ? interactivePayloadPreviewText(qr.interactive_payload)
                    : qr.content_text}
                </p>
                {attachmentOf(qr) && (
                  <p className="text-muted-foreground flex items-center gap-1 truncate text-xs">
                    <Paperclip aria-hidden className="size-3 shrink-0" />
                    {attachmentOf(qr)?.filename}
                  </p>
                )}
              </div>
              {canManage && (
                <div className="flex shrink-0 gap-1">
                  <IconButton
                    label={t('editNamed', { name: qr.title })}
                    size="icon-sm"
                    onClick={() => openEdit(qr)}
                  >
                    <Pencil className="h-4 w-4" />
                  </IconButton>
                  <IconButton
                    label={t('deleteNamed', { name: qr.title })}
                    size="icon-sm"
                    onClick={() => remove(qr.id)}
                    className="text-destructive hover:bg-destructive/10"
                  >
                    <Trash2 className="h-4 w-4" />
                  </IconButton>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <Dialog open={!!draft} onOpenChange={(o) => !o && closeDialog()}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{draft?.id ? t('editTitle') : t('new')}</DialogTitle>
          </DialogHeader>
          {draft && (
            <div className="max-h-[70svh] space-y-3 overflow-y-auto">
              <Field
                label={t('shortcut')}
                hint={t('shortcutHint')}
                error={shortcutError ?? undefined}
                labelClassName="text-xs text-muted-foreground"
              >
                {(control) => (
                  <div className="relative">
                    <span
                      aria-hidden
                      className="text-muted-foreground pointer-events-none absolute inset-y-0 left-3 flex items-center font-mono text-sm"
                    >
                      /
                    </span>
                    <Input
                      {...control}
                      value={draft.shortcut}
                      onChange={(e) => {
                        setShortcutError(null);
                        setDraft({
                          ...draft,
                          shortcut: shortcutWhileTyping(e.target.value),
                        });
                      }}
                      placeholder={t('shortcutPlaceholder')}
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      className="bg-muted text-foreground pl-6 font-mono"
                    />
                  </div>
                )}
              </Field>
              <Field
                label={t('name')}
                labelClassName="text-xs text-muted-foreground"
              >
                {(control) => (
                  <Input
                    {...control}
                    value={draft.title}
                    onChange={(e) =>
                      setDraft({ ...draft, title: e.target.value })
                    }
                    placeholder={t('nameOptionalPlaceholder')}
                    className="bg-muted text-foreground"
                  />
                )}
              </Field>
              <div className="flex gap-2">
                <KindTab
                  active={draft.kind === 'text'}
                  label={t('kindText')}
                  onClick={() => setDraft({ ...draft, kind: 'text' })}
                />
                <KindTab
                  active={draft.kind === 'interactive'}
                  label={t('kindInteractive')}
                  onClick={() => setDraft({ ...draft, kind: 'interactive' })}
                />
              </div>
              {draft.kind === 'text' ? (
                <>
                  <QuickReplyVariableEditor
                    value={draft.content_text}
                    onChange={(content_text) =>
                      setDraft({ ...draft, content_text })
                    }
                    caption={
                      draft.attachment
                        ? {
                            placeholder: t('captionPlaceholder'),
                            maxLength: QUICK_REPLY_LIMITS.caption,
                          }
                        : undefined
                    }
                  />
                  <AttachmentField
                    attachment={draft.attachment}
                    uploading={uploading}
                    onPick={() => fileInput.current?.click()}
                    onRemove={removeAttachment}
                  />
                  <input
                    ref={fileInput}
                    type="file"
                    accept={ATTACHMENT_ACCEPT}
                    className="hidden"
                    data-testid="quick-reply-file"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (file) void pickFile(file);
                    }}
                  />
                </>
              ) : (
                <InteractiveBuilder
                  value={draft.interactive_payload}
                  onChange={(p) =>
                    setDraft({ ...draft, interactive_payload: p })
                  }
                />
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={closeDialog} disabled={saving}>
              {t('cancel')}
            </Button>
            <Button
              onClick={save}
              disabled={
                saving ||
                uploading ||
                (draft?.kind === 'text' &&
                  unknownVariables(draft.content_text).length > 0)
              }
            >
              {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
              {t('save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function KindTab({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={
        active
          ? 'border-primary bg-primary/10 text-primary flex-1 rounded-md border px-3 py-1.5 text-sm font-medium'
          : 'border-border bg-muted text-muted-foreground hover:text-foreground flex-1 rounded-md border px-3 py-1.5 text-sm font-medium'
      }
    >
      {label}
    </button>
  );
}

function AttachmentField({
  attachment,
  uploading,
  onPick,
  onRemove,
}: {
  attachment: DraftAttachment | null;
  uploading: boolean;
  onPick: () => void;
  onRemove: () => void;
}) {
  const t = useTranslations('Settings.quickReplies');
  const url =
    attachment &&
    mediaSrc(libraryMediaUrl(QUICK_REPLY_MEDIA_BUCKET, attachment.path));
  return (
    <div className="space-y-2">
      <div>
        <p className="text-sm font-medium">{t('attachment')}</p>
        <p className="text-muted-foreground text-xs">{t('attachmentHint')}</p>
      </div>
      {attachment && url ? (
        <div className="border-border bg-muted/40 flex items-start gap-3 rounded-lg border p-3">
          {attachment.kind === 'image' ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={url}
              alt={attachment.filename}
              className="max-h-32 rounded-lg object-cover"
            />
          ) : attachment.kind === 'video' ? (
            <video src={url} controls className="max-h-32 rounded-lg" />
          ) : (
            <FileText
              aria-hidden
              className="text-muted-foreground size-8 shrink-0"
            />
          )}
          <div className="min-w-0 flex-1 space-y-2">
            <p className="truncate text-sm">{attachment.filename}</p>
            {attachment.size > 0 && (
              <p className="text-muted-foreground text-xs">
                {t('attachmentSize', { size: megabytes(attachment.size) })}
              </p>
            )}
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={uploading}
                onClick={onPick}
              >
                {uploading && <Loader2 className="size-4 animate-spin" />}
                {uploading ? t('attachmentUploading') : t('replaceFile')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={uploading}
                onClick={onRemove}
              >
                {t('removeFile')}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          disabled={uploading}
          onClick={onPick}
        >
          {uploading ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Paperclip className="size-4" />
          )}
          {uploading ? t('attachmentUploading') : t('attachFile')}
        </Button>
      )}
    </div>
  );
}
