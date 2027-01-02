'use client';
// Retransmissions per GB of each cluster in every hour of the last seven days. Per GB, because the clusters
// have very different traffic, and in steps of ten times, because the rates are as far apart.
import { useState } from 'react';
import HoverTip from '@/components/charts/HoverTip';
import { ratePerGb } from '@/lib/analytics/aggregate';
import { HEAT_COLORS } from '@/lib/chart-tokens';
import type { ClusterHours } from '@/lib/clusters';
import { clockTime, formatBytes, formatCount, formatInteger, formatRate, shortDate } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { useTheme } from '@/lib/theme/ThemeContext';

const LIMITS = [10, 100, 1000, 10_000];
/** 0 for none at all, then one more with each limit that is reached. */
const stepOf = (rate: number) => (rate === 0 ? 0 : 1 + LIMITS.filter((limit) => rate >= limit).length);
/** A gap of so many hours has room for words. */
const WIDE_GAP = 36;

type Cluster = ClusterHours['clusters'][number];
const rateAt = ({ retransmissions, bytes }: Cluster, i: number) =>
  (retransmissions[i] === null || bytes[i] === null ? null : ratePerGb(retransmissions[i]!, bytes[i]!));

/** The hours in order: one with a value on its own, those without one together. */
function runs(rates: (number | null)[]): { from: number; length: number; rate: number | null }[] {
  const found: { from: number; length: number; rate: number | null }[] = [];
  rates.forEach((rate, i) => {
    const last = found.at(-1);
    if (rate === null && last?.rate === null) last.length += 1;
    else found.push({ from: i, length: 1, rate });
  });
  return found;
}

export default function RetransmissionHours({ data: { hours, clusters } }: { data: ClusterHours }) {
  const { t, lang } = useLanguage();
  const { theme } = useTheme();
  const colors = HEAT_COLORS[theme];
  const [over, setOver] = useState<{ name: string; hour: number } | null>(null);
  const left = (i: number) => (i / hours.length) * 100;
  const days = hours.flatMap((h, i) => (new Date(h).getHours() === 0 ? [{ at: left(i), label: shortDate(h, lang) }] : []));
  const steps = ['0', ...LIMITS.map((n) => t('clusters.hours.under', { value: formatInteger(n, lang) })), t('clusters.hours.from', { value: formatInteger(LIMITS.at(-1)!, lang) })];
  const gridCls = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 sm:grid-cols-[8rem_minmax(0,1fr)_4rem]';

  return (
    <>
      <p className="mb-3 text-xs text-muted">{t('clusters.hours.note')}</p>
      <p aria-hidden className="mb-1 text-right text-axis">{t('clusters.hours.max')}</p>
      <div className="flex flex-col gap-1.5">
        {clusters.map((cluster, n) => {
          const rates = hours.map((_, i) => rateAt(cluster, i));
          const known = rates.filter((r) => r !== null);
          const hour = over?.name === cluster.name ? over.hour : null;
          const below = n < clusters.length / 2;
          return (
            <div key={cluster.name} className={gridCls}>
              <span className="truncate text-xs font-medium" title={cluster.name}>{cluster.name}</span>
              <div
                data-testid={`hours-${cluster.name}`}
                className="relative order-last col-span-2 sm:order-none sm:col-span-1"
                onPointerOver={(e) => {
                  const at = (e.target as HTMLElement).dataset.hour;
                  setOver(at === undefined ? null : { name: cluster.name, hour: Number(at) });
                }}
                onPointerLeave={() => setOver(null)}
              >
                <div
                  role="img"
                  aria-label={known.length ? t('clusters.hours.label', { name: cluster.name, max: formatRate(Math.max(...known)), hours: known.length }) : t('clusters.hours.labelEmpty', { name: cluster.name })}
                  className="grid h-5 overflow-hidden rounded-sm"
                  style={{ gridTemplateColumns: `repeat(${hours.length}, minmax(0, 1fr))` }}
                >
                  {runs(rates).map(({ from, length, rate }) => (rate === null ? (
                    <span key={from} data-empty className="ui-no-data flex items-center justify-center overflow-hidden" style={{ gridColumn: `${from + 1} / span ${length}` }}>
                      {length >= WIDE_GAP ? <span className="whitespace-nowrap rounded-sm bg-[var(--ui-card-solid)] px-1.5 text-axis">{t('clusters.state.empty')}</span> : null}
                    </span>
                  ) : (
                    <span key={from} data-hour={from} data-step={stepOf(rate)} style={{ gridColumn: from + 1, backgroundColor: colors[stepOf(rate)] }} />
                  )))}
                </div>
                {hour === null || rates[hour] === null ? null : (
                  <>
                    <span aria-hidden className="pointer-events-none absolute inset-y-0 outline-2 outline-ink dark:outline-white" style={{ left: `${left(hour)}%`, width: `${100 / hours.length}%` }} />
                    <HoverTip testId="hours-tip" x={left(hour + 0.5)} y={below ? 100 : 0} above={!below} title={`${cluster.name}, ${shortDate(hours[hour], lang)} ${clockTime(hours[hour])}`} rows={[
                      { name: t('clusters.hours.rate'), value: formatRate(rates[hour]), color: colors[stepOf(rates[hour]!)] },
                      { name: t('metric.RETRANSMISSIONS'), value: formatInteger(cluster.retransmissions[hour], lang) },
                      { name: t('metric.DATA_TRANSFERRED'), value: formatBytes(cluster.bytes[hour]!) },
                    ]} />
                  </>
                )}
              </div>
              <span className="text-right text-xs tabular-nums text-secondary">{known.length ? formatCount(Math.max(...known)) : '—'}</span>
            </div>
          );
        })}
      </div>
      <div aria-hidden className={gridCls}>
        <div className="relative col-span-2 mt-1 h-4 overflow-hidden sm:col-span-1 sm:col-start-2">
          {days.map(({ at, label }) => (
            <span key={at} className={`absolute h-full border-l border-[var(--ui-border)] pl-1 text-axis tabular-nums ${at > 90 ? 'max-sm:hidden' : ''}`} style={{ left: `${at}%` }}>{label}</span>
          ))}
        </div>
      </div>
      <ul className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        {steps.map((label, i) => (
          <li key={label} className="flex items-center gap-1.5">
            <span aria-hidden className="size-3 rounded-sm" style={{ backgroundColor: colors[i] }} />
            {label}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="ui-no-data size-3 rounded-sm" />
          {t('clusters.state.empty')}
        </li>
      </ul>
    </>
  );
}
