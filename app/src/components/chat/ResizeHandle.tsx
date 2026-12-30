'use client';

import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { shownSize, sizeLimits, type ChatSize, type ChatSurface } from './use-chat-size';

const KEY_STEP = 32;

const view = () => ({ width: window.innerWidth, height: window.innerHeight });

/**
 * Drag handle of the chat: the left edge of the drawer, or the lower right
 * corner of the iframe window. Arrow keys resize too; a double click brings
 * back the default size.
 */
export default function ResizeHandle({
  surface,
  size,
  onResize,
  onReset,
}: {
  surface: ChatSurface;
  size: ChatSize;
  onResize: (box: { width: number; height: number }) => void;
  onReset: () => void;
}) {
  const { t } = useLanguage();
  const drag = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const isDrawer = surface === 'drawer';
  const shown = shownSize(surface, size, view());
  const limits = sizeLimits(surface, view());

  const resizeTo = (width: number, height: number) =>
    onResize(shownSize(surface, { width, height, large: false }, view()));

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    // Captured, so the pointer can cross the iframe without losing the drag.
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, ...shown };
  };
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const from = drag.current;
    if (!from) return;
    // The drawer grows to the left. The window is centered, so it grows on both sides.
    if (isDrawer) resizeTo(from.width + from.x - e.clientX, from.height);
    else resizeTo(from.width + 2 * (e.clientX - from.x), from.height + 2 * (e.clientY - from.y));
  };
  const endDrag = () => {
    drag.current = null;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const wider = isDrawer ? 'ArrowLeft' : 'ArrowRight';
    const narrower = isDrawer ? 'ArrowRight' : 'ArrowLeft';
    if (e.key === wider) resizeTo(shown.width + KEY_STEP, shown.height);
    else if (e.key === narrower) resizeTo(shown.width - KEY_STEP, shown.height);
    else if (e.key === 'Home') resizeTo(limits.min.width, isDrawer ? shown.height : limits.min.height);
    else if (e.key === 'End') resizeTo(limits.max.width, isDrawer ? shown.height : limits.max.height);
    else if (!isDrawer && e.key === 'ArrowDown') resizeTo(shown.width, shown.height + KEY_STEP);
    else if (!isDrawer && e.key === 'ArrowUp') resizeTo(shown.width, shown.height - KEY_STEP);
    else return;
    e.preventDefault();
  };

  const events = {
    onPointerDown,
    onPointerMove,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onKeyDown,
    onDoubleClick: onReset,
  };

  if (isDrawer) {
    return (
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('chat.resizeWidth')}
        aria-valuenow={shown.width}
        aria-valuemin={limits.min.width}
        aria-valuemax={limits.max.width}
        title={t('chat.resizeWidth')}
        tabIndex={0}
        {...events}
        className="group absolute inset-y-0 left-0 z-10 hidden w-3 cursor-ew-resize touch-none items-center justify-center outline-none lg:flex"
      >
        <span className="h-12 w-1 rounded-full bg-ink/20 group-hover:bg-chartViolet group-focus-visible:bg-chartViolet dark:bg-white/25" />
      </div>
    );
  }
  return (
    <button
      type="button"
      aria-label={t('chat.resizeBoth')}
      title={t('chat.resizeBoth')}
      {...events}
      className="group absolute bottom-0 right-0 z-10 h-5 w-5 cursor-nwse-resize touch-none outline-none"
    >
      <span className="absolute bottom-1 right-1 h-2.5 w-2.5 rounded-br border-b-2 border-r-2 border-ink/40 group-hover:border-chartViolet group-focus-visible:border-chartViolet dark:border-white/50" />
    </button>
  );
}
