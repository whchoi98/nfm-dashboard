'use client';

import { Minus, OctagonAlert, TrendingDown, TrendingUp, TriangleAlert } from 'lucide-react';
import { SERIES_COLORS, STATUS } from '@/lib/chart-tokens';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import ZtdSparkline from './ztd/ZtdSparkline';

export type StatStatus = keyof typeof STATUS;
export type StatTrend = 'up' | 'down' | 'flat';

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const TREND_ICONS: Record<StatTrend, typeof TrendingUp> = {
  up: TrendingUp,
  down: TrendingDown,
  flat: Minus,
};

/**
 * SnowUI-style stat tile: big value + delta badge + mini sparkline.
 * Trend is dual-encoded (lucide icon direction + signed %), never color-alone;
 * an optional status tints the sparkline and shows as a dot ('ok') or as an icon
 * with a visible word ('warn', 'danger').
 * `testId` overrides the label-derived root data-testid — required for
 * non-ASCII/Korean labels, whose slug collapses to the colliding 'stat-'.
 */
export default function StatDelta({
  label,
  value,
  unit,
  deltaPct,
  trend,
  spark,
  status,
  testId,
  note,
}: {
  label: string;
  value: string | number;
  unit?: string;
  deltaPct?: number;
  trend?: StatTrend;
  spark?: number[];
  status?: StatStatus;
  testId?: string;
  /** A short line under the value, e.g. what it covers. */
  note?: string;
}) {
  const { t } = useLanguage();
  const StatusIcon = status === 'danger' ? OctagonAlert : TriangleAlert;
  const effectiveTrend: StatTrend =
    trend ?? (deltaPct == null || deltaPct === 0 ? 'flat' : deltaPct > 0 ? 'up' : 'down');
  const TrendIcon = TREND_ICONS[effectiveTrend];
  const sparkColor = status ? STATUS[status] : SERIES_COLORS[0];

  return (
    <div
      data-testid={testId ?? `stat-${slug(label)}`}
      className="rounded-card bg-surface p-5 text-ink dark:bg-white/5 dark:text-white"
    >
      <p className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-ink/60 dark:text-white/60">
        {status === 'ok' ? (
          <span
            className="inline-block h-2 w-2 rounded-full"
            style={{ backgroundColor: STATUS.ok }}
            aria-hidden
          />
        ) : null}
        {label}
        {status === 'ok' ? <span className="sr-only">({t('status.healthy')})</span> : null}
        {status && status !== 'ok' ? (
          <span className="inline-flex items-center gap-1 text-ink dark:text-white">
            <StatusIcon size={14} strokeWidth={2} aria-hidden style={{ color: STATUS[status] }} />
            <span className="font-semibold">
              {t(`anomalies.severity.${status === 'danger' ? 'critical' : 'warn'}`)}
            </span>
          </span>
        ) : null}
      </p>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-2xl font-semibold tracking-tight tabular-nums">
            {value}
            {unit ? (
              <span className="ml-1 text-sm font-medium text-ink/60 dark:text-white/60">{unit}</span>
            ) : null}
          </p>
          {deltaPct != null ? (
            <span className="mt-1 flex items-center gap-1 text-xs font-medium text-ink/70 dark:text-white/70">
              <TrendIcon size={14} strokeWidth={1.5} aria-label={effectiveTrend} />
              <span className="tabular-nums">
                {deltaPct > 0 ? '+' : ''}
                {deltaPct.toFixed(1)}%
              </span>
            </span>
          ) : null}
          {note ? <p className="mt-1 text-xs text-ink/60 dark:text-white/60">{note}</p> : null}
        </div>
        {spark ? <ZtdSparkline values={spark} color={sparkColor} /> : null}
      </div>
    </div>
  );
}
