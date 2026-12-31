'use client';
// One line of the map. It lies between boxes and cards; its end dots and its value lie on top,
// so that a line which only passes behind a card can be told from one that ends there.
import { memo } from 'react';
import { EdgeLabelRenderer, type EdgeProps } from 'reactflow';
import type { Theme } from '@/lib/theme/ThemeContext';
import { LINK_COLORS, MAP_COLORS } from '@/lib/chart-tokens';
import type { MapStatus } from '@/lib/topology-map/view';
import type { LinkPath, Point } from './link-path';

export interface LinkData {
  path: LinkPath;
  width: number;
  status: MapStatus;
  active: boolean | undefined;
  /** Under the pointer. */
  raised: boolean;
  /** Names and value, for the tooltip of the browser. */
  title: string;
  label: (Point & { text: string }) | null;
  theme: Theme;
  onSelect: (id: string) => void;
}

/** Above the cards (see TopologyMapView). */
const TOP = 3;
const CENTERED = 'absolute left-0 top-0';
const moveTo = ({ x, y }: Point) => `translate(-50%, -50%) translate(${x}px, ${y}px)`;

function MapLinkEdge({ id, data }: EdgeProps<LinkData>) {
  if (!data) return null;
  const { path, width, status, active, raised, title, label, theme, onSelect } = data;
  const color = LINK_COLORS[theme][status];
  const opacity = active === false ? 0.15 : status === 'ok' && !active && !raised ? 0.65 : 1;
  return (
    <>
      <g data-link={id} data-status={status} data-active={active}>
        <title>{title}</title>
        <path d={path.d} fill="none" stroke={color} strokeWidth={width} opacity={opacity} />
        {/* A line of 1px is hard to hit. */}
        <path d={path.d} fill="none" stroke="transparent" strokeWidth={Math.max(width, 14)} />
      </g>
      {active === false ? null : (
        <EdgeLabelRenderer>
          {[path.start, path.end].map((point, i) => (
            <span
              key={i}
              data-dot
              aria-hidden
              className={`${CENTERED} h-2 w-2 rounded-full border`}
              style={{
                transform: moveTo(point), zIndex: TOP, backgroundColor: color, borderColor: MAP_COLORS[theme].card,
              }}
            />
          ))}
          {label ? (
            // For the pointer only: the list beside the map says the same and has the keyboard.
            <button
              type="button"
              tabIndex={-1}
              aria-hidden
              data-label={id}
              onClick={() => onSelect(id)}
              className={`${CENTERED} pointer-events-auto cursor-pointer whitespace-nowrap rounded-full border px-1.5 text-xs font-semibold leading-4 tabular-nums`}
              style={{
                transform: moveTo(label), zIndex: TOP, backgroundColor: MAP_COLORS[theme].map,
                ...(status === 'ok' ? { borderColor: MAP_COLORS[theme].border } : { color, borderColor: color }),
              }}
            >
              {label.text}
            </button>
          ) : null}
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export default memo(MapLinkEdge);
