'use client';
// One card of the map: a button of CARD_W x CARD_H whose name was split into lines before (layout.ts).
import { memo } from 'react';
import { Handle, Position, type NodeProps } from 'reactflow';
import type { Theme } from '@/lib/theme/ThemeContext';
import { LINK_COLORS, MAP_COLORS } from '@/lib/chart-tokens';
import { CARD_H, CARD_W } from '@/lib/topology-map/layout';
import type { MapStatus } from '@/lib/topology-map/view';
import { STATUS_MARK } from './labels';

export interface CardData {
  id: string;
  /** The whole name, for the tooltip. */
  name: string;
  lines: string[];
  detail: string;
  label: string;
  status: MapStatus;
  /** Undefined without a selection. */
  active: boolean | undefined;
  selected: boolean;
  /** No line ends here in this view: the name steps back but stays readable. */
  quiet: boolean;
  theme: Theme;
  onSelect: (id: string) => void;
}

/** reactflow measures where a line may start from these; the drawn line does not use them. */
const HANDLE = 'pointer-events-none opacity-0';

function MapCardNode({ data }: NodeProps<CardData>) {
  const { theme, status, selected } = data;
  const mark = STATUS_MARK[status];
  const strong = selected ? 'currentColor' : mark ? LINK_COLORS[theme][status] : null;
  return (
    <>
      <Handle type="target" position={Position.Left} isConnectable={false} className={HANDLE} />
      <button
        type="button"
        data-card={data.id}
        data-active={data.active}
        aria-pressed={selected}
        aria-label={data.label}
        title={data.name}
        onClick={() => data.onSelect(data.id)}
        className="pointer-events-auto flex cursor-pointer flex-col justify-center rounded-lg border px-[7px] text-left text-ink dark:text-white"
        style={{
          width: CARD_W,
          height: CARD_H,
          backgroundColor: MAP_COLORS[theme].card,
          borderColor: strong ?? MAP_COLORS[theme].border,
          // Not a wider border, which would move the text.
          boxShadow: strong ? `0 0 0 ${selected ? 1 : 0.5}px ${strong}` : undefined,
        }}
      >
        {data.lines.map((line, i) => (
          <span
            key={i}
            className={`block whitespace-nowrap text-[13px] leading-[15px] ${
              data.quiet ? 'text-ink/70 dark:text-white/70' : 'font-semibold'
            }`}
          >
            {line}
          </span>
        ))}
        <span className="flex w-full items-baseline justify-between gap-1 text-xs leading-[14px]">
          <span className="truncate tabular-nums text-ink/70 dark:text-white/70">{data.detail}</span>
          {mark ? (
            <span aria-hidden className="font-bold" style={{ color: LINK_COLORS[theme][status] }}>{mark}</span>
          ) : null}
        </span>
      </button>
      <Handle type="source" position={Position.Right} isConnectable={false} className={HANDLE} />
    </>
  );
}

export default memo(MapCardNode);
