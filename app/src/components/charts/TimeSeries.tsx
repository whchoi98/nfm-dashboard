'use client';

import { useMemo } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { AXIS_TEXT, LINE_DASH, lineStyle, ZTD_OVERRIDES } from '@/lib/chart-tokens';
import { clockTime } from '@/lib/format';
import { useTheme } from '@/lib/theme/ThemeContext';
import ChartTooltip from './ChartTooltip';

export interface TimePoint {
  t: string; // ISO timestamp
  v: number;
}
export interface TimeSeriesInput {
  name: string;
  points: TimePoint[];
  /** A line to compare with, such as the same hours of yesterday: grey and thin, and it takes no color of the others. */
  role?: 'reference';
  /** For a line that may run exactly on another one. */
  dashed?: boolean;
}

/**
 * The time of this chart that another chart has under the pointer, null when it has none there. The nearest
 * one within half a step: CloudWatch counts its five minutes from the minute of the question, flows by the clock.
 */
export function timeAt(times: string[], at: string | null): string | null {
  if (!at || times.length === 0) return null;
  const ms = times.map((time) => Date.parse(time));
  const away = ms.map((time) => Math.abs(time - Date.parse(at)));
  const nearest = away.indexOf(Math.min(...away));
  const step = ms.length > 1 ? Math.min(...ms.slice(1).map((time, i) => time - ms[i])) : 0;
  return away[nearest] <= step / 2 ? times[nearest] : null;
}

/**
 * Multi-series line chart on a shared time axis. Colors come from the fixed
 * order of lineStyle; a legend is rendered for >= 2 series (dataviz rule).
 * The HoverSync props are additive and optional: `onActiveTimeChange` fires
 * the hovered point's timestamp key (null on leave) so sibling widgets can
 * sync, and `activeT` draws a crosshair at the time of this chart that is
 * meant by it (timeAt). Callers that pass neither (overview page) are unchanged.
 */
export default function TimeSeries({
  series,
  valueFormatter = (n: number) => String(n),
  height = 260,
  activeT = null,
  onActiveTimeChange,
}: {
  series: TimeSeriesInput[];
  valueFormatter?: (n: number) => string;
  height?: number;
  activeT?: string | null;
  onActiveTimeChange?: (t: string | null) => void;
}) {
  const { t } = useLanguage();
  const { theme } = useTheme();

  const { rows, keys } = useMemo(() => {
    const byTime = new Map<string, Record<string, number | string>>();
    for (const s of series) {
      for (const p of s.points) {
        const row = byTime.get(p.t) ?? { t: p.t };
        row[s.name] = p.v;
        byTime.set(p.t, row);
      }
    }
    const rows = [...byTime.values()].sort((a, b) =>
      String(a.t).localeCompare(String(b.t)),
    );
    return { rows, keys: series.map((s) => s.name) };
  }, [series]);

  if (rows.length === 0) {
    return (
      <div
        className="flex items-center justify-center text-sm text-muted"
        style={{ height }}
      >
        {t('chart.empty')}
      </div>
    );
  }

  const active = timeAt(rows.map((r) => String(r.t)), activeT);
  let colored = 0;
  const looks = series.map((s) => {
    if (s.role === 'reference') return { color: ZTD_OVERRIDES[theme].neutral, dash: undefined, width: 1.5 };
    const { color, dash } = lineStyle(colored++, theme);
    return { color, dash: s.dashed ? LINE_DASH : dash, width: 2 };
  });

  return (
    <div className="text-ink dark:text-white">
      {keys.length >= 2 ? (
        <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1">
          {keys.map((k, i) => (
            <li key={k} className="flex items-center gap-1.5 text-xs text-muted">
              <svg width={16} height={8} aria-hidden className="shrink-0">
                <line x1={0} x2={16} y1={4} y2={4} stroke={looks[i].color} strokeWidth={looks[i].width} strokeDasharray={looks[i].dash} />
              </svg>
              {k}
            </li>
          ))}
        </ul>
      ) : null}
      <ResponsiveContainer width="100%" height={height}>
        <LineChart
          data={rows}
          // Room for half of the last time label.
          margin={{ top: 8, right: 20, bottom: 0, left: 0 }}
          onMouseMove={
            onActiveTimeChange
              ? (state) =>
                  onActiveTimeChange(state.activeLabel != null ? String(state.activeLabel) : null)
              : undefined
          }
          onMouseLeave={onActiveTimeChange ? () => onActiveTimeChange(null) : undefined}
        >
          <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.08} />
          <XAxis
            dataKey="t"
            tickFormatter={clockTime}
            tick={AXIS_TEXT}
            axisLine={false}
            tickLine={false}
            minTickGap={40}
          />
          <YAxis
            tickFormatter={valueFormatter}
            tick={AXIS_TEXT}
            axisLine={false}
            tickLine={false}
            width={64}
          />
          <Tooltip
            cursor={{ stroke: 'currentColor', strokeOpacity: 0.2 }}
            content={({ active, payload, label }) =>
              active && payload?.length ? (
                <ChartTooltip
                  title={clockTime(String(label))}
                  rows={payload.map((p) => ({
                    name: String(p.name),
                    value: valueFormatter(Number(p.value)),
                    color: String(p.color),
                  }))}
                />
              ) : null
            }
          />
          {/* Synced crosshair — only when the shared activeT exists on THIS chart's axis. */}
          {active ? (
            <ReferenceLine
              x={active}
              stroke="currentColor"
              strokeOpacity={0.35}
              strokeDasharray="4 4"
            />
          ) : null}
          {keys.map((k, i) => (
            <Line
              key={k}
              type="monotone"
              dataKey={k}
              stroke={looks[i].color}
              strokeWidth={looks[i].width}
              strokeDasharray={looks[i].dash}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 0 }}
              connectNulls
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
