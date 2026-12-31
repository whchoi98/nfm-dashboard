'use client';
// The box of a namespace, of what is outside, or of the EC2 nodes, and its title. The box lies
// under the lines and the title over them, or a thick line would hide a name.
import { memo } from 'react';
import type { NodeProps } from 'reactflow';
import type { Theme } from '@/lib/theme/ThemeContext';
import { MAP_COLORS } from '@/lib/chart-tokens';
import { CLUSTER_H, TITLE_H } from '@/lib/topology-map/layout';

export interface BoxData { w: number; h: number; theme: Theme }
export interface TitleData { title: string; cluster: string | null; w: number; theme: Theme }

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

export const MapTitleNode = memo(function MapTitleNode({ data: { title, cluster, w, theme } }: NodeProps<TitleData>) {
  return (
    <div
      className="rounded px-1.5 text-xs text-secondary"
      style={{ maxWidth: w - 2 * TITLE_AT.x, backgroundColor: MAP_COLORS[theme].box }}
    >
      <p className="truncate font-semibold" style={{ lineHeight: `${TITLE_H - 5}px` }}>{title}</p>
      {/* On its own line: behind a long namespace it would be cut off, and two boxes would look alike. */}
      {cluster ? <p className="truncate font-medium text-muted" style={{ lineHeight: `${CLUSTER_H}px` }}>{cluster}</p> : null}
    </div>
  );
});
