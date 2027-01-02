'use client';

import { useId, useMemo } from 'react';
import {
  CartesianGrid,
  Line,
  Area,
  ComposedChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { AXIS_TEXT, LINE_DASH, lineStyle, ZTD_OVERRIDES } from '@/lib/chart-tokens';
import { clockTime, shortDate } from '@/lib/format';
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
  /** Use a stable palette index across the two overview charts and KPI icons. */
  colorIndex?: number;
  area?: boolean;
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
 * meant by it (timeAt).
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
  const { t, lang } = useLanguage();
  const gradientId = useId();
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

  const longRange = Date.parse(String(rows.at(-1)!.t)) - Date.parse(String(rows[0].t)) >= 86_400_000;
  const stamp = (time: string) => longRange ? `${shortDate(time, lang)} ${clockTime(time)}` : clockTime(time);
  const active = timeAt(rows.map((r) => String(r.t)), activeT);
  const activeRow = active ? rows.find((r) => r.t === active) : null;
  let colored = 0;
  const looks = series.map((s) => {
    if (s.role === 'reference') return { color: ZTD_OVERRIDES[theme].neutral, dash: LINE_DASH, width: 1.6 };
    const { color, dash } = lineStyle(s.colorIndex ?? colored++, theme);
    return { color, dash: s.dashed ? LINE_DASH : dash, width: 2.3 };
  });

  return (
    <div className="@container text-ink dark:text-white">
      {keys.length >= 2 || series[0]?.area ? (
        <ul className="mb-3 flex min-h-5 flex-wrap items-center gap-x-4 gap-y-1">
          {keys.map((k, i) => (
            <li key={k} className="flex min-w-0 items-center gap-1.5 text-xs text-muted [overflow-wrap:anywhere]">
              <svg width={16} height={8} aria-hidden className="shrink-0">
                <line x1={0} x2={16} y1={4} y2={4} stroke={looks[i].color} strokeWidth={looks[i].width} strokeDasharray={looks[i].dash} />
              </svg>
              {k}
              {activeRow && typeof activeRow[k] === 'number' ? (
                <span className="hidden whitespace-nowrap font-semibold tabular-nums text-[var(--ui-title)] @min-[25rem]:inline">{valueFormatter(activeRow[k])}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart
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
          <defs>
            {series.map((s, i) => s.area ? (
              <linearGradient key={i} id={`${gradientId}-${i}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={looks[i].color} stopOpacity={0.25} />
                <stop offset="100%" stopColor={looks[i].color} stopOpacity={0.015} />
              </linearGradient>
            ) : null)}
          </defs>
          <CartesianGrid vertical={false} stroke="var(--ui-border)" strokeDasharray="4 4" />
          <XAxis
            dataKey="t"
            tickFormatter={longRange ? (time) => shortDate(time, lang) : clockTime}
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
            width="auto"
          />
          <Tooltip
            isAnimationActive={false}
            cursor={{ stroke: 'currentColor', strokeOpacity: 0.2 }}
            content={({ active, payload, label }) =>
              active && payload?.length ? (
                <ChartTooltip
                  title={stamp(String(label))}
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
          {keys.map((k, i) => {
            const style = {
              type: 'monotone' as const,
              dataKey: k,
              stroke: looks[i].color,
              strokeWidth: looks[i].width,
              strokeDasharray: looks[i].dash,
              isAnimationActive: false,
              dot: series[i].points.length === 1,
              activeDot: { r: 4, strokeWidth: 2, stroke: 'var(--ui-card)' },
              connectNulls: true,
            };
            return series[i].area
              ? <Area key={k} {...style} fill={`url(#${gradientId}-${i})`} />
              : <Line key={k} {...style} />;
          })}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
