'use client';

import { useEffect, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export const suggestionOptionId = (menuId: string, key: string) =>
  `${menuId}-${key}`;

interface SuggestionMenuProps<T> {
  /** id del listbox; cada opción es `${id}-${itemKey(item)}`. */
  id: string;
  /** Nombre accesible de la lista. */
  label: string;
  /** Encima de la caja (compositor) o debajo (panel del contacto). */
  placement?: 'above' | 'below';
  view: 'loading' | 'error' | 'empty' | 'options';
  /** Lo que se lee cuando `view` no es 'options'. */
  message: string;
  items: T[];
  itemKey: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  activeIndex: number;
  onActiveChange: (index: number) => void;
  onPick: (item: T) => void;
  /** Líneas bajo la lista o bajo el mensaje. */
  footer?: ReactNode;
}

export function SuggestionMenu<T>({
  id,
  label,
  placement = 'above',
  view,
  message,
  items,
  itemKey,
  renderItem,
  activeIndex,
  onActiveChange,
  onPick,
  footer,
}: SuggestionMenuProps<T>) {
  const activeKey = items[activeIndex] ? itemKey(items[activeIndex]) : '';
  useEffect(() => {
    // jsdom no implementa scrollIntoView: el `?.` es obligatorio.
    if (activeKey)
      document
        .getElementById(suggestionOptionId(id, activeKey))
        ?.scrollIntoView?.({ block: 'nearest' });
  }, [id, activeKey]);

  return (
    <div
      className={cn(
        'absolute inset-x-0 z-30',
        placement === 'above' ? 'bottom-full mb-2' : 'top-full mt-2'
      )}
    >
      <div className="border-border bg-popover text-popover-foreground overflow-hidden rounded-xl border shadow-lg">
        {view === 'options' ? (
          <ul
            id={id}
            role="listbox"
            aria-label={label}
            className="max-h-[min(20rem,45dvh)] overflow-y-auto p-1"
          >
            {items.map((item, index) => (
              <li
                key={itemKey(item)}
                id={suggestionOptionId(id, itemKey(item))}
                role="option"
                aria-selected={index === activeIndex}
                // El foco no sale de la caja de texto.
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => {
                  if (index !== activeIndex) onActiveChange(index);
                }}
                onClick={() => onPick(item)}
                className={cn(
                  'flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm pointer-coarse:min-h-11',
                  index === activeIndex && 'bg-muted'
                )}
              >
                {renderItem(item)}
              </li>
            ))}
          </ul>
        ) : (
          <p id={id} className="text-muted-foreground px-3 py-2.5 text-sm">
            {message}
          </p>
        )}
        {footer}
      </div>
    </div>
  );
}
