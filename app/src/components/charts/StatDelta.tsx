'use client';

import { Minus, TrendingDown, TrendingUp } from 'lucide-react';
import StatusMark, { STATUS_WORD } from '@/components/cards/StatusMark';
import { SERIES_COLORS, STATUS } from '@/lib/chart-tokens';
import { formatNumber, formatParam } from '@/lib/format';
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
 * Stat tile: label, big number, and a change that says what it compares with.
 * The trend is an icon and a signed %, never color alone. A status stands at
 * the end of the label line (StatusMark: a pill only for a problem), whose
 * height is fixed, so the numbers of a row of tiles stand on one line. Where a
 * label may wrap, the grid around the tiles takes .ui-stat-row.
 * `testId` overrides the label-derived root data-testid — required for
 * non-ASCII/Korean labels, whose slug collapses to the colliding 'stat-'.
 */
export default function StatDelta({
  label,
  value,
  unit,
  deltaPct,
  compare,
  trend,
  spark,
  status,
  testId,
  note,
  detail,
}: {
  label: string;
  value: string | number;
  unit?: string;
  deltaPct?: number;
  /** What the change compares with, e.g. "than the hour before". Shown only beside a change. */
  compare?: string;
  trend?: StatTrend;
  /** A trend line, only where the trend itself is worth its place. */
  spark?: number[];
  status?: StatStatus;
  testId?: string;
  /** A short line under the value, e.g. what it covers. */
  note?: string;
  /** Further figures next to the label, where their width leaves the trend line beside the value. */
  detail?: string;
}) {
  const { t, lang } = useLanguage();
  const text = typeof value === 'number' ? formatParam(value, lang) : value;
  const effectiveTrend: StatTrend =
    trend ?? (deltaPct == null || deltaPct === 0 ? 'flat' : deltaPct > 0 ? 'up' : 'down');
  const TrendIcon = TREND_ICONS[effectiveTrend];
  const sparkColor = status && status !== 'ok' ? STATUS[status] : SERIES_COLORS[0];

  return (
    <div data-testid={testId ?? `stat-${slug(label)}`} className="ui-card text-ink dark:text-white">
      <div className="flex min-h-5 flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs font-medium text-muted">
          {label}
          {detail ? <span className="font-normal tabular-nums">{detail}</span> : null}
        </p>
        {status ? <StatusMark status={status} label={t(STATUS_WORD[status])} /> : null}
      </div>
      <div className="@container mt-2 flex flex-wrap items-end justify-between gap-3">
        {/* At the top, so that a taller trend line or neighbor does not push the number down. */}
        <div className="self-start">
          {/* A long value ("15,552.6/GB", "less than $0.01") is smaller in a narrow tile, so it stays on one line; the line height is the same. */}
          <p
            className={`leading-8 font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere] [word-break:keep-all] ${
              text.length > 8 ? 'text-xl @min-[11rem]:text-2xl' : 'text-2xl'
            }`}
          >
            {text}
            {unit ? (
              <span className="ml-1 text-sm font-medium text-muted">{unit}</span>
            ) : null}
          </p>
          {deltaPct != null ? (
            <span className="mt-1 flex flex-wrap items-center gap-x-1 text-xs font-medium text-secondary">
              <TrendIcon size={14} strokeWidth={1.5} aria-hidden />
              <span className="tabular-nums">
                {deltaPct > 0 ? '+' : ''}
                {formatNumber(deltaPct)}%
              </span>
              {compare ? <span className="break-keep font-normal text-muted">{compare}</span> : null}
            </span>
          ) : null}
          {note ? <p className="mt-1 break-keep text-xs text-muted">{note}</p> : null}
        </div>
        {spark ? <ZtdSparkline values={spark} color={sparkColor} /> : null}
      </div>
    </div>
  );
}
