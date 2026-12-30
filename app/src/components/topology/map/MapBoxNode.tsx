'use client';
// The box of a namespace, of what is outside, or of the EC2 nodes, and its title. The box lies
// under the lines and the title over them, or a thick line would hide a name.
import { memo } from 'react';
import type { NodeProps } from 'reactflow';
import type { Theme } from '@/lib/theme/ThemeContext';
import { MAP_COLORS } from '@/lib/chart-tokens';
import { TITLE_H } from '@/lib/topology-map/layout';

export interface BoxData { w: number; h: number; theme: Theme }
export interface TitleData { title: string; w: number; theme: Theme }

/** From the corner of the box, inside its border. */
export const TITLE_AT = { x: 5, y: 3 };

export const MapBoxNode = memo(function MapBoxNode({ data: { w, h, theme } }: NodeProps<BoxData>) {
  return (
    <div
      className="rounded-xl border"
      style={{ width: w, height: h, backgroundColor: MAP_COLORS[theme].box, borderColor: MAP_COLORS[theme].border }}
    />
  );
});

export const MapTitleNode = memo(function MapTitleNode({ data: { title, w, theme } }: NodeProps<TitleData>) {
  return (
    <p
      className="truncate rounded px-1.5 text-xs font-semibold text-ink/70 dark:text-white/70"
      style={{ maxWidth: w - 2 * TITLE_AT.x, lineHeight: `${TITLE_H - 5}px`, backgroundColor: MAP_COLORS[theme].box }}
    >
      {title}
    </p>
  );
});
