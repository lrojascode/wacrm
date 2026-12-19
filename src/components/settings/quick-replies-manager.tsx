'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Loader2,
  MessageSquare,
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
import type { QuickReply, QuickReplyKind } from '@/types';

interface DraftState {
  id?: string;
  title: string;
  shortcut: string;
  kind: QuickReplyKind;
  content_text: string;
  interactive_payload: InteractiveMessagePayload;
}

function emptyDraft(): DraftState {
  return {
    title: '',
    shortcut: '',
    kind: 'text',
    content_text: '',
    interactive_payload: blankButtonsPayload(),
  };
}

export function QuickRepliesManager() {
  const canManage = useCan('send-messages');
  const [shortcutError, setShortcutError] = useState<string | null>(null);
  const t = useTranslations('Settings.quickReplies');
  const tErrors = useTranslations('Ui.errors');
  const [items, setItems] = useState<QuickReply[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [saving, setSaving] = useState(false);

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
    });
  };

  const save = useCallback(async () => {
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
    if (draft.kind === 'text' && !draft.content_text.trim()) {
      toast.error(t('textRequired'));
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
        : { title, shortcut, kind: 'text', content_text: draft.content_text };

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
          default:
            toast.error(tErrors(statusErrorKey(res.status)));
        }
        return;
      }
      toast.success(draft.id ? t('updated') : t('created'));
      setDraft(null);
      invalidateQuickReplies();
      await load();
    } catch {
      toast.error(tErrors('network'));
    } finally {
      setSaving(false);
    }
  }, [draft, load, t, tErrors]);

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

      <Dialog open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{draft?.id ? t('editTitle') : t('new')}</DialogTitle>
          </DialogHeader>
          {draft && (
            <div className="max-h-[70vh] space-y-3 overflow-y-auto">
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
                <QuickReplyVariableEditor
                  value={draft.content_text}
                  onChange={(content_text) =>
                    setDraft({ ...draft, content_text })
                  }
                />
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
            <Button
              variant="outline"
              onClick={() => setDraft(null)}
              disabled={saving}
            >
              {t('cancel')}
            </Button>
            <Button
              onClick={save}
              disabled={
                saving ||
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
