'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

/** The drawer uses the width only; the iframe window uses both. */
export type ChatSurface = 'drawer' | 'modal';

export interface ChatSize {
  /** The size the user set, in px. It survives enlarging and shrinking. */
  width: number;
  height: number;
  large: boolean;
}

type Box = { width: number; height: number };

export const CHAT_SIZE_KEY = 'nfm-chat-size';

const DEFAULTS: Record<ChatSurface, ChatSize> = {
  drawer: { width: 416, height: 640, large: false },
  modal: { width: 420, height: 640, large: false },
};
const LARGE_WIDTH = 1152;

function onWindowResize(notify: () => void) {
  window.addEventListener('resize', notify);
  return () => window.removeEventListener('resize', notify);
}
const windowSize = () => `${window.innerWidth}x${window.innerHeight}`;

export function sizeLimits(surface: ChatSurface, view: Box): { min: Box; max: Box } {
  return {
    min: { width: 360, height: 400 },
    max: {
      width: surface === 'drawer' ? Math.floor(view.width * 0.9) : view.width - 32,
      height: Math.floor(view.height * 0.9),
    },
  };
}

/** The size on screen: the user's or the enlarged one, kept inside a window of size `view`. */
export function shownSize(surface: ChatSurface, size: ChatSize, view: Box): Box {
  const { min, max } = sizeLimits(surface, view);
  const largeWidth = size.width < LARGE_WIDTH ? LARGE_WIDTH : max.width;
  const fit = (value: number, side: keyof Box) => Math.round(Math.min(max[side], Math.max(min[side], value)));
  return {
    width: fit(size.large ? largeWidth : size.width, 'width'),
    height: fit(size.large ? max.height : size.height, 'height'),
  };
}

export function parseChatSizes(raw: string | null): Record<ChatSurface, ChatSize> {
  let stored: Partial<Record<ChatSurface, Partial<ChatSize> | null>> = {};
  try {
    stored = JSON.parse(raw ?? '{}') ?? {};
  } catch {
    // Not JSON: the defaults stay.
  }
  const read = (surface: ChatSurface): ChatSize => {
    const { width, height, large } = stored[surface] ?? {};
    const d = DEFAULTS[surface];
    return {
      width: Number.isFinite(width) ? width! : d.width,
      height: Number.isFinite(height) ? height! : d.height,
      large: large === true,
    };
  };
  return { drawer: read('drawer'), modal: read('modal') };
}

function loadSizes() {
  try {
    return parseChatSizes(localStorage.getItem(CHAT_SIZE_KEY));
  } catch {
    return DEFAULTS; // storage blocked
  }
}

/** Size of one chat surface, remembered in this browser. */
export function useChatSize(surface: ChatSurface) {
  const [size, setSize] = useState(DEFAULTS[surface]);
  // Renders again when the browser window changes: the size on screen depends on it.
  useSyncExternalStore(onWindowResize, windowSize, () => '');

  useEffect(() => setSize(loadSizes()[surface]), [surface]);

  const change = useCallback(
    (next: ChatSize) => {
      setSize(next);
      try {
        localStorage.setItem(CHAT_SIZE_KEY, JSON.stringify({ ...loadSizes(), [surface]: next }));
      } catch {
        // Not remembered, but it works for this visit.
      }
    },
    [surface],
  );

  return {
    size,
    resize: (box: Box) => change({ ...box, large: false }),
    toggleLarge: () => change({ ...size, large: !size.large }),
    reset: () => change(DEFAULTS[surface]),
  };
}
