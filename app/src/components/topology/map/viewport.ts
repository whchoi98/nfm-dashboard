// Which part of the map is in view, and how large. Pure: the component measures and applies.
import type { Rect } from '@/lib/topology-map/layout';

export interface View { x: number; y: number; zoom: number }

/** Below this the smallest text of the map (12px) would be under 11px. */
export const MIN_FIRST_ZOOM = 0.92;
const MAX_FIRST_ZOOM = 1.25;
export const MIN_ZOOM = 0.3;
export const MAX_ZOOM = 2;
const PAD = 12;

/**
 * The first view and the height the drawing takes. `comfortable` is the height up to the bottom of
 * the window and decides the zoom, `max` is the most the drawing may take. A map that does not fit
 * at MIN_FIRST_ZOOM starts at its top left corner and is moved by dragging.
 */
export function firstView(
  map: { width: number; height: number },
  room: { width: number; comfortable: number; max: number },
): View & { height: number } {
  const fit = Math.min(
    (room.width - 2 * PAD) / Math.max(map.width, 1),
    (room.comfortable - 2 * PAD) / Math.max(map.height, 1),
  );
  const zoom = Math.min(MAX_FIRST_ZOOM, Math.max(MIN_FIRST_ZOOM, fit));
  return {
    x: Math.max(PAD, (room.width - map.width * zoom) / 2),
    y: PAD,
    zoom,
    height: Math.min(Math.ceil(map.height * zoom) + 2 * PAD, room.max),
  };
}

/** The smallest move that brings `place` into view, zooming out only when it is larger; null when it is in view. */
export function reveal(view: View, size: { width: number; height: number }, place: Rect): View | null {
  const inView = place.x * view.zoom + view.x >= 0
    && (place.x + place.w) * view.zoom + view.x <= size.width
    && place.y * view.zoom + view.y >= 0
    && (place.y + place.h) * view.zoom + view.y <= size.height;
  if (inView) return null;
  const zoom = Math.max(MIN_ZOOM, Math.min(
    view.zoom, (size.width - 2 * PAD) / place.w, (size.height - 2 * PAD) / place.h));
  const move = (offset: number, start: number, length: number, room: number) => {
    const from = start * zoom + offset;
    const to = from + length * zoom;
    if (from < PAD) return offset + PAD - from;
    return to > room - PAD ? offset + room - PAD - to : offset;
  };
  return {
    x: move(view.x, place.x, place.w, size.width),
    y: move(view.y, place.y, place.h, size.height),
    zoom,
  };
}
