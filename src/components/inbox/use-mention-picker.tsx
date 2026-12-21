'use client';

import {
  useEffect,
  useId,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useTranslations } from 'next-intl';
import { findTriggerToken } from '@/lib/inbox/trigger-token';
import { rankMembers, type RankedMembers } from '@/lib/notes/mention-match';
import {
  loadMentionMembers,
  useMentionMembers,
  type MentionMember,
} from '@/lib/notes/mention-members';
import {
  MENTION_QUERY_MAX,
  mentionLabel,
  serializeMentions,
  type PickedMention,
} from '@/lib/notes/mentions';
import { initials } from '@/lib/initials';
import { SuggestionMenu, suggestionOptionId } from './suggestion-menu';

const NOTHING: RankedMembers = { items: [], total: 0, unavailable: [] };

interface MentionPickerOptions {
  /** Lo que se ve en la caja. */
  value: string;
  onChange: (next: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  /** `usuario:empresa` de quien escribe. Null: sin menú. */
  scope: string | null;
  /** Falso fuera del modo nota. */
  enabled: boolean;
  placement?: 'above' | 'below';
}

export function useMentionPicker({
  value,
  onChange,
  textareaRef,
  scope,
  enabled,
  placement = 'above',
}: MentionPickerOptions) {
  const t = useTranslations('Inbox.mentions');
  const menuId = useId();
  const members = useMentionMembers();
  const [caret, setCaret] = useState<number | null>(null);
  const [dismissedStart, setDismissedStart] = useState<number | null>(null);
  // La opción activa vale para lo escrito cuando se eligió: al cambiar, vuelve a la primera.
  const [activeChoice, setActiveChoice] = useState({ query: '', index: 0 });
  const [picked, setPicked] = useState<PickedMention[]>([]);

  const found =
    enabled && scope && caret !== null
      ? findTriggerToken(value, caret, '@', MENTION_QUERY_MAX)
      : null;
  // Olvidar el cierre con Escape cuando el cursor sale de esa palabra (durante el render, no en un efecto).
  if (found === null && dismissedStart !== null) setDismissedStart(null);
  // La palabra con `@` que tiene el menú abierto, o null.
  const token = found !== null && found.start !== dismissedStart ? found : null;
  const open = token !== null;
  const list = members.key === scope ? members : null;
  const ranked = token && list ? rankMembers(list.items, token.query) : NOTHING;
  const view: 'closed' | 'loading' | 'error' | 'empty' | 'options' = !token
    ? 'closed'
    : !list || list.status === 'idle' || list.status === 'loading'
      ? 'loading'
      : list.status === 'error'
        ? 'error'
        : ranked.items.length > 0
          ? 'options'
          : token.query === '' || ranked.unavailable.length > 0
            ? 'empty'
            : 'closed';
  const active =
    token && activeChoice.query === token.query
      ? Math.min(activeChoice.index, Math.max(ranked.items.length - 1, 0))
      : 0;
  const setActive = (index: number) =>
    setActiveChoice({ query: token?.query ?? '', index });

  useEffect(() => {
    if (open && scope) void loadMentionMembers(scope);
  }, [open, scope]);

  // Clic o toque fuera: cerrar.
  const tokenStart = token?.start;
  useEffect(() => {
    if (view === 'closed' || tokenStart === undefined) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        (textareaRef.current?.contains(target) ||
          document.getElementById(menuId)?.parentElement?.contains(target))
      )
        return;
      setDismissedStart(tokenStart);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [view, tokenStart, menuId, textareaRef]);

  const pick = (member: MentionMember) => {
    if (!token) return;
    const name = mentionLabel(member.full_name);
    const inserted = `@${name} `;
    // Si ya había un espacio detrás de la palabra, no se duplica.
    const next =
      value.slice(0, token.start) +
      inserted +
      value.slice(token.end).replace(/^ /, '');
    const position = token.start + inserted.length;
    setPicked((current) =>
      current.some((entry) => entry.userId === member.user_id)
        ? current
        : [...current, { userId: member.user_id, name }]
    );
    onChange(next);
    setCaret(position);
    requestAnimationFrame(() => {
      const field = textareaRef.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(position, position);
    });
  };

  /** Verdadero: la tecla era del menú y quien llama no debe hacer nada más. */
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (view === 'closed') return false;
    // Componiendo con un IME (coreano, tildes muertas): la tecla es del IME.
    if (event.nativeEvent.isComposing) return true;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (token) setDismissedStart(token.start);
      return true;
    }
    if (view === 'loading' && event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      return true;
    }
    if (view === 'options') {
      const count = ranked.items.length;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActive((active + 1) % count);
        return true;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActive((active - 1 + count) % count);
        return true;
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
        event.preventDefault();
        pick(ranked.items[active]);
        return true;
      }
    }
    return false;
  };

  /** En `onChange`, `onSelect`, `onClick` y `onKeyUp` de la caja. */
  const syncCaret = (field: HTMLTextAreaElement) =>
    setCaret(
      field.selectionStart === field.selectionEnd ? field.selectionStart : null
    );

  const menu: ReactNode = (
    <>
      {view !== 'closed' && (
        <SuggestionMenu
          id={menuId}
          label={t('menuLabel')}
          placement={placement}
          view={view}
          message={t(
            view === 'loading'
              ? 'loading'
              : view === 'error'
                ? 'error'
                : 'empty'
          )}
          items={ranked.items}
          itemKey={(member) => member.user_id}
          activeIndex={active}
          onActiveChange={setActive}
          onPick={pick}
          renderItem={(member) => (
            <>
              <span
                aria-hidden
                className="bg-muted text-foreground grid size-6 shrink-0 place-items-center overflow-hidden rounded-full text-[10px] font-bold"
              >
                {member.avatar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={member.avatar_url}
                    alt=""
                    className="size-full object-cover"
                  />
                ) : (
                  initials(member.full_name, 2)
                )}
              </span>
              <span className="min-w-0 flex-1 truncate font-medium">
                {member.full_name}
              </span>
            </>
          )}
          footer={
            <>
              {view === 'options' && ranked.total > ranked.items.length && (
                <p className="border-border text-muted-foreground border-t px-3 py-1.5 text-[11px]">
                  {t('more', { count: ranked.total - ranked.items.length })}
                </p>
              )}
              {ranked.unavailable.length > 0 && (
                <p className="border-border text-muted-foreground border-t px-3 py-1.5 text-[11px]">
                  {t('cannotSee', {
                    names: ranked.unavailable
                      .map((member) => member.full_name)
                      .join(', '),
                  })}
                </p>
              )}
              {view === 'options' && (
                <p className="border-border text-muted-foreground border-t px-3 py-1.5 text-[11px] pointer-coarse:hidden">
                  {t('hint')}
                </p>
              )}
            </>
          }
        />
      )}
      <span role="status" aria-live="polite" className="sr-only">
        {view === 'options' ? t('results', { count: ranked.total }) : ''}
      </span>
    </>
  );

  const activeMember = view === 'options' ? ranked.items[active] : undefined;
  return {
    /** Va justo antes del `<textarea>`, dentro de un contenedor `relative`. */
    menu,
    onKeyDown,
    syncCaret,
    /** Atributos de la caja mientras el menú puede abrirse. No añadas `role`. */
    textareaProps:
      enabled && scope
        ? {
            'aria-autocomplete': 'list' as const,
            'aria-haspopup': 'listbox' as const,
            'aria-controls': view === 'options' ? menuId : undefined,
            'aria-activedescendant': activeMember
              ? suggestionOptionId(menuId, activeMember.user_id)
              : undefined,
          }
        : {},
    /** De lo que se ve en la caja a lo que se guarda. */
    serialize: (display: string) => serializeMentions(display, picked),
    /** Tras guardar: olvidar a quién se eligió. */
    reset: () => {
      setPicked([]);
      setCaret(null);
    },
  };
}
