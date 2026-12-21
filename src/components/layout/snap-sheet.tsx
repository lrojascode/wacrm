'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Drawer } from '@base-ui/react/drawer';
import { useBackToClose } from '@/lib/inbox/back-layers';
import { cn } from '@/lib/utils';

export type SnapHeight = 'half' | 'full';

/** Fraction of the viewport the sheet covers at half height. */
const HALF = 0.55;

export interface SnapSheetProps {
  open: boolean;
  height: SnapHeight;
  onHeightChange: (height: SnapHeight) => void;
  /** Fixes the full height: no handle, and dragging does not change it. */
  locked?: boolean;
  /** Id of the visible title the caller renders (goes on the popup). */
  labelledBy: string;
  /** Handle texts, in the caller's language. */
  labels: { expand: string; collapse: string; dragHint: string };
  /** Pixels the sheet covers at the bottom: its height at half, 0 at full or closed. */
  onCoverChange?: (px: number) => void;
  /** Escape, the close gesture and Back go through here: the caller decides. */
  onRequestClose: () => void;
  children: ReactNode;
}

/**
 * Bottom sheet with two heights. At half height it is not modal and has no
 * veil: the page behind it can be read, scrolled and tabbed to. At full height
 * focus is trapped and the same veil as MOBILE_DIALOG_SHEET dims the page.
 * The popup is sized to the height it is at, so its footer is always visible.
 */
export function SnapSheet({
  open,
  height,
  onHeightChange,
  locked = false,
  labelledBy,
  labels,
  onCoverChange,
  onRequestClose,
  children,
}: SnapSheetProps) {
  const full = height === 'full';
  const hintId = useId();
  // State, not a ref: the popup mounts after `open` flips and the effect must run then.
  const [popup, setPopup] = useState<HTMLDivElement | null>(null);
  const cover = useRef(onCoverChange);
  useEffect(() => {
    cover.current = onCoverChange;
  });

  useBackToClose(open, onRequestClose);

  useEffect(() => {
    if (!open || full || !popup) {
      cover.current?.(0);
      return;
    }
    const report = () =>
      cover.current?.(Math.round(popup.getBoundingClientRect().height));
    report();
    const observer = new ResizeObserver(report);
    observer.observe(popup);
    return () => {
      observer.disconnect();
      cover.current?.(0);
    };
  }, [open, full, popup]);

  const onHandleKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      onHeightChange('full');
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      onHeightChange('half');
    }
  };

  return (
    <Drawer.Root
      open={open}
      snapPoints={[HALF, 1]}
      snapPoint={full ? 1 : HALF}
      onSnapPointChange={(point) => {
        if (locked) return;
        onHeightChange(point === 1 ? 'full' : 'half');
      }}
      modal={full ? 'trap-focus' : false}
      disablePointerDismissal
      swipeDirection="down"
      onOpenChange={(next) => {
        if (!next) onRequestClose();
      }}
    >
      <Drawer.Portal>
        <Drawer.Popup
          ref={setPopup}
          aria-labelledby={labelledBy}
          style={{ height: full ? '100dvh' : `${HALF * 100}dvh` }}
          className={cn(
            'bg-popover text-popover-foreground fixed inset-x-0 bottom-0 z-50 flex max-h-dvh flex-col rounded-t-2xl outline-none',
            'pr-[max(1rem,env(safe-area-inset-right))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))]',
            'translate-y-[calc(var(--drawer-snap-point-offset,0px)+var(--drawer-swipe-movement-y,0px))] transition-transform duration-200 ease-out',
            'data-ending-style:translate-y-full data-starting-style:translate-y-full motion-reduce:transition-none',
            full && 'shadow-[0_0_0_100vmax_rgb(16_19_27/0.35)]'
          )}
        >
          {!locked && (
            <>
              <button
                type="button"
                aria-label={full ? labels.collapse : labels.expand}
                aria-expanded={full}
                aria-describedby={hintId}
                onClick={() => onHeightChange(full ? 'half' : 'full')}
                onKeyDown={onHandleKey}
                className="focus-visible:ring-ring mx-auto flex h-6 w-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-md outline-none focus-visible:ring-2"
              >
                <span
                  aria-hidden
                  className="bg-muted-foreground/40 h-1 w-9 rounded-full"
                />
              </button>
              <span id={hintId} className="sr-only">
                {labels.dragHint}
              </span>
            </>
          )}
          {children}
        </Drawer.Popup>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
