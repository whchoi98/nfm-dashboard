'use client';
// The traffic of each cluster in a small chart of its own. On one scale a cluster with a thousandth of the
// traffic of another is a flat line, so each has its own and says its highest value. The time is the same.
import { useState, type PointerEvent } from 'react';
import Link from 'next/link';
import { withQuery } from '@/app/home/links';
import type { Series } from '@/lib/analytics/aggregate';
import { LINE_COLORS } from '@/lib/chart-tokens';
import { clockTime, formatBytes, shortDate } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { useTheme } from '@/lib/theme/ThemeContext';

const DAY = 86_400_000;

/**
 * The parts of the line: a time without a value is a gap and not a straight way across it. By the clock and
 * not by the times of the other charts, since all clusters can lack the same one. CloudWatch may be a minute off.
 */
function parts(times: string[], values: Map<string, number>, step: number): number[][] {
  const found: number[][] = [];
  times.forEach((t, i) => {
    if (!values.has(t)) return;
    const last = found.at(-1)?.at(-1);
    if (last !== undefined && Date.parse(t) - Date.parse(times[last]) < step * 1.5) found.at(-1)!.push(i);
    else found.push([i]);
  });
  return found;
}

function Chart({ name, points, times, step, over, onOver }: {
  name: string;
  points: Series['points'];
  /** Of all charts, in order. */
  times: string[];
  /** From one value to the next, in ms. */
  step: number;
  /** The time under the pointer, of any of the charts. */
  over: number | null;
  onOver: (index: number | null) => void;
}) {
  const { t, lang } = useLanguage();
  const { theme } = useTheme();
  const color = LINE_COLORS[theme][0];
  const values = new Map(points.map((p) => [p.t, p.v]));
  const max = Math.max(...points.map((p) => p.v));
  const [from, to] = [Date.parse(times[0]), Date.parse(times.at(-1)!)];
  const x = (i: number) => (to > from ? ((Date.parse(times[i]) - from) / (to - from)) * 100 : 50);
  const y = (i: number) => 100 - (max > 0 ? (values.get(times[i])! / max) * 100 : 0);
  const label = (at: string) => [to - from > DAY ? shortDate(at, lang) : null, clockTime(at)].filter(Boolean).join(' ');
  const follow = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const at = from + (box.width ? (e.clientX - box.left) / box.width : 0) * (to - from);
    onOver(times.reduce((best, time, i) => (Math.abs(Date.parse(time) - at) < Math.abs(Date.parse(times[best]) - at) ? i : best), 0));
  };
  const value = over === null ? null : values.get(times[over]);

  return (
    <div data-testid={`traffic-${name}`} className="min-w-0">
      <p className="flex items-baseline justify-between gap-2 text-sm">
        <Link href={withQuery('/', { cluster: name })} className="truncate font-medium underline-offset-2 hover:underline" title={name}>{name}</Link>
        <span className="shrink-0 text-xs tabular-nums text-secondary">
          {points.length === 0 ? null : over === null ? t('clusters.traffic.max', { value: formatBytes(max) }) : value === undefined ? '—' : formatBytes(value!)}
        </span>
      </p>
      {points.length === 0 ? (
        <p className="ui-no-data mt-2 flex h-16 items-center justify-center rounded-sm text-xs text-secondary">{t('clusters.state.empty')}</p>
      ) : (
        <svg
          role="img"
          aria-label={t('clusters.traffic.label', { name, max: formatBytes(max), last: formatBytes(points.at(-1)!.v) })}
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="mt-2 h-16 w-full overflow-visible border-b border-[var(--ui-border)]"
          onPointerMove={follow}
          onPointerLeave={() => onOver(null)}
        >
          {/* The whole area answers the pointer, not only the line. */}
          <rect width={100} height={100} fill="transparent" />
          {parts(times, values, step).map((part) => {
            const line = `M${part.map((i) => `${x(i)} ${y(i)}`).join('L')}`;
            return (
              <g key={part[0]}>
                <path d={`${line}V100H${x(part[0])}Z`} fill={color} fillOpacity={0.12} />
                {/* A value between two gaps has no length and is a dot. */}
                <path d={part.length > 1 ? line : `${line}h0.01`} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              </g>
            );
          })}
          {over === null ? null : (
            <line x1={x(over)} x2={x(over)} y1={0} y2={100} stroke="currentColor" strokeOpacity={0.35} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
          )}
        </svg>
      )}
      <p className="mt-1 flex justify-between text-axis tabular-nums">
        <span>{label(times[0])}</span>
        {over === null ? null : <span className="font-medium text-secondary">{label(times[over])}</span>}
        <span>{label(times.at(-1)!)}</span>
      </p>
    </div>
  );
}

export default function TrafficCharts({ names, traffic, step }: { names: string[]; traffic: Series[]; step: number }) {
  const { t } = useLanguage();
  const [over, setOver] = useState<number | null>(null);
  const times = [...new Set(traffic.flatMap((s) => s.points.map((p) => p.t)))].sort();
  // By name, so that a chart keeps its place while the table above changes its order.
  const charts = [...names].sort().map((name) => ({ name, points: traffic.find((s) => s.label === name)?.points ?? [] }));
  return (
    <>
      <p className="mb-3 text-xs text-muted">{t('clusters.traffic.note')}</p>
      <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-4">
        {charts.map(({ name, points }) => (
          <Chart key={name} name={name} points={points} times={times.length ? times : [new Date().toISOString()]} step={step} over={times.length ? over : null} onOver={setOver} />
        ))}
      </div>
    </>
  );
}
