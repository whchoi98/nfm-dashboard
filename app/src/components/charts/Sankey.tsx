'use client';

import { useMemo } from 'react';
import { ResponsiveContainer, Sankey as RechartsSankey, Tooltip, useChartWidth } from 'recharts';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { SERIES_COLORS, TOKENS } from '@/lib/chart-tokens';
import { fitText } from '@/lib/fit-text';
import ChartTooltip from './ChartTooltip';

export interface SankeyInputNode {
  name: string;
}

export interface SankeyInputLink {
  source: number;
  target: number;
  value: number;
}

export interface SankeyInput {
  nodes: SankeyInputNode[];
  links: SankeyInputLink[];
}

// Minimal shape of the props recharts passes to a custom node renderer.
interface NodeShapeProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  index?: number;
  payload?: { name?: string; value?: number; depth?: number };
}

/**
 * recharts v3 Sankey throws on empty data, self-links and circular link sets,
 * so the input is sanitized first: out-of-range / self / non-positive links
 * are dropped, and any link that would close a cycle over the already-accepted
 * set is skipped. If nothing valid remains, the empty state renders instead.
 */
function sanitize(data: SankeyInput | null | undefined): {
  nodes: SankeyInputNode[];
  links: SankeyInputLink[];
  maxDepth: number;
  /** Nodes in the fullest column. */
  fullest: number;
} {
  const nodes = data?.nodes ?? [];
  const raw = data?.links ?? [];
  const adj: number[][] = Array.from({ length: nodes.length }, () => []);
  const reaches = (from: number, to: number): boolean => {
    const stack = [from];
    const seen = new Set<number>();
    while (stack.length) {
      const n = stack.pop()!;
      if (n === to) return true;
      if (seen.has(n)) continue;
      seen.add(n);
      for (const m of adj[n]) stack.push(m);
    }
    return false;
  };
  const links: SankeyInputLink[] = [];
  for (const l of raw) {
    if (!Number.isInteger(l.source) || !Number.isInteger(l.target)) continue;
    if (l.source < 0 || l.source >= nodes.length) continue;
    if (l.target < 0 || l.target >= nodes.length) continue;
    if (l.source === l.target) continue; // self-link
    if (!Number.isFinite(l.value) || l.value <= 0) continue;
    if (reaches(l.target, l.source)) continue; // would create a cycle
    adj[l.source].push(l.target);
    links.push({ source: l.source, target: l.target, value: l.value });
  }
  // Longest path over the accepted DAG = depth of the right-most column,
  // used to flip terminal labels inward so they stay inside the viewport.
  const memo = new Map<number, number>();
  const longestFrom = (n: number): number => {
    const cached = memo.get(n);
    if (cached != null) return cached;
    memo.set(n, 0); // adj is acyclic by construction; placeholder for safety
    let best = 0;
    for (const m of adj[n]) best = Math.max(best, 1 + longestFrom(m));
    memo.set(n, best);
    return best;
  };
  let maxDepth = 0;
  for (let n = 0; n < nodes.length; n++) maxDepth = Math.max(maxDepth, longestFrom(n));
  // The column of a node, as recharts places it: the longest way to it, and the last one for a node without links onward.
  const depth = nodes.map(() => 0);
  const deepen = (n: number): void => {
    for (const m of adj[n]) if (depth[m] < depth[n] + 1) { depth[m] = depth[n] + 1; deepen(m); }
  };
  const targets = new Set(links.map((l) => l.target));
  for (let n = 0; n < nodes.length; n++) if (!targets.has(n)) deepen(n);
  const columns = new Map<number, number>();
  for (let n = 0; n < nodes.length; n++) {
    const column = adj[n].length === 0 ? maxDepth : depth[n];
    columns.set(column, (columns.get(column) ?? 0) + 1);
  }
  return { nodes: [...nodes], links, maxDepth, fullest: Math.max(0, ...columns.values()) };
}

const NODE_WIDTH = 12;
const MARGIN = 8;
/** Between two nodes at least: a line of 12px text. */
const NAME_ROW = 15;
/** Height that the values of the fullest column share. */
const VALUES_HEIGHT = 100;
/** Between a node and its name, and between two names on the same line. */
const NAME_GAP = 6;

function NodeShape({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  index = 0,
  payload,
  maxDepth,
  valueFormatter,
}: NodeShapeProps & { maxDepth: number; valueFormatter: (n: number) => string }) {
  const chartWidth = useChartWidth() ?? 0;
  if (!Number.isFinite(x) || !Number.isFinite(y) || width <= 0 || height <= 0) return <g />;
  const depth = payload?.depth ?? 0;
  const atEnd = maxDepth > 0 && depth >= maxDepth;
  const columnGap = (chartWidth - 2 * MARGIN - NODE_WIDTH) / Math.max(1, maxDepth) - NODE_WIDTH;
  // The names of the last two columns share the space between them.
  const room = (depth >= maxDepth - 1 ? columnGap / 2 : columnGap) - NAME_GAP * 1.5;
  // Draw-only clamp: tiny flows otherwise get sub-pixel rects that disappear.
  const drawH = Math.max(height, 2);
  return (
    <g>
      <rect x={x} y={y} width={width} height={drawH} rx={2} fill={SERIES_COLORS[index % SERIES_COLORS.length]}>
        <title>{`${payload?.name ?? ''}: ${valueFormatter(Number(payload?.value ?? 0))}`}</title>
      </rect>
      <text
        x={atEnd ? x - NAME_GAP : x + width + NAME_GAP}
        y={y + height / 2}
        dy={4}
        textAnchor={atEnd ? 'end' : 'start'}
        fontSize={12}
        fill="var(--ui-text-secondary)"
        pointerEvents="none"
      >
        {fitText(payload?.name ?? '', room)}
      </text>
    </g>
  );
}

/** Flow diagram (e.g. VPC → TGW → VPC transfer volumes) on recharts v3 Sankey. */
export default function Sankey({
  data,
  valueFormatter = (n: number) => String(n),
  height = 300,
}: {
  data: SankeyInput;
  valueFormatter?: (n: number) => string;
  height?: number;
}) {
  const { t } = useLanguage();
  const { nodes, links, maxDepth, fullest } = useMemo(() => sanitize(data), [data]);

  // Every node has its name beside it, so a full column makes the chart higher instead of its rows narrower.
  const gaps = Math.max(1, fullest - 1);
  const chartHeight = Math.max(height, gaps * NAME_ROW + VALUES_HEIGHT + 2 * MARGIN);
  const nodePadding = Math.max(NAME_ROW, Math.min(24, Math.floor((chartHeight - 2 * MARGIN) / 2 / gaps)));

  if (nodes.length === 0 || links.length === 0) {
    return (
      <div
        data-testid="chart-sankey"
        className="flex items-center justify-center text-sm text-muted"
        style={{ height }}
      >
        {t('chart.empty')}
      </div>
    );
  }

  return (
    <div data-testid="chart-sankey" className="text-ink dark:text-white">
      <ResponsiveContainer width="100%" height={chartHeight}>
        <RechartsSankey
          data={{ nodes, links }}
          nodePadding={nodePadding}
          nodeWidth={NODE_WIDTH}
          margin={{ top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN }}
          link={{ stroke: TOKENS.chartBlue, strokeOpacity: 0.45, fill: 'none' }}
          node={(props: NodeShapeProps) => (
            <NodeShape {...props} maxDepth={maxDepth} valueFormatter={valueFormatter} />
          )}
        >
          <Tooltip
            content={({ active, payload }) =>
              active && payload?.length ? (
                <ChartTooltip
                  rows={payload.map((p, i) => ({
                    name: String(p.name ?? i),
                    value: valueFormatter(Number(p.value ?? 0)),
                    color: TOKENS.chartBlue,
                  }))}
                />
              ) : null
            }
          />
        </RechartsSankey>
      </ResponsiveContainer>
    </div>
  );
}
