'use client';
// The box of a namespace, of what is outside, or of the EC2 nodes. It lies under the lines.
import { memo } from 'react';
import type { NodeProps } from 'reactflow';
import type { Theme } from '@/lib/theme/ThemeContext';
import { MAP_COLORS } from '@/lib/chart-tokens';
import { TITLE_H } from '@/lib/topology-map/layout';

export interface BoxData { title: string; w: number; h: number; theme: Theme }

function MapBoxNode({ data: { title, w, h, theme } }: NodeProps<BoxData>) {
  return (
    <div
      className="rounded-xl border px-2.5"
      style={{ width: w, height: h, backgroundColor: MAP_COLORS[theme].box, borderColor: MAP_COLORS[theme].border }}
    >
      <p
        className="truncate text-xs font-semibold text-ink/70 dark:text-white/70"
        style={{ lineHeight: `${TITLE_H}px` }}
      >
        {title}
      </p>
    </div>
  );
}

export default memo(MapBoxNode);
