'use client';

import { Minus, TrendingDown, TrendingUp, type LucideIcon } from 'lucide-react';
import StatusMark, { STATUS_WORD } from '@/components/cards/StatusMark';
import type { STATUS } from '@/lib/chart-tokens';
import { formatNumber, formatParam } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';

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
  status,
  analysisHint,
  testId,
  note,
  detail,
  symbol,
}: {
  label: string;
  value: string | number;
  unit?: string;
  deltaPct?: number;
  /** What the change compares with, e.g. "than the hour before". Shown only beside a change. */
  compare?: string;
  trend?: StatTrend;
  status?: StatStatus;
  analysisHint?: import('@/lib/chat/types').ChatHint;
  testId?: string;
  /** A short line under the value, e.g. what it covers. */
  note?: string;
  /** Further figures next to the label. */
  detail?: string;
  /** Tie a key figure to its line on a chart. */
  symbol?: { icon: LucideIcon; color: string };
}) {
  const { t, lang } = useLanguage();
  const text = typeof value === 'number' ? formatParam(value, lang) : value;
  const effectiveTrend: StatTrend =
    trend ?? (deltaPct == null || deltaPct === 0 ? 'flat' : deltaPct > 0 ? 'up' : 'down');
  const TrendIcon = TREND_ICONS[effectiveTrend];

  return (
    <div data-testid={testId ?? `stat-${slug(label)}`} className="ui-card ui-stat text-[var(--ui-title)]">
      <div className="flex min-h-5 flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="flex min-w-0 flex-auto items-center gap-2">
          {symbol ? (
            <span className="ui-stat-icon" style={{ color: symbol.color }}>
              <symbol.icon size={17} strokeWidth={1.9} aria-hidden />
            </span>
          ) : null}
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 break-keep text-[13px] font-semibold text-secondary [overflow-wrap:anywhere]">
            {label}
            {detail ? <span className="text-xs font-normal text-muted tabular-nums [text-wrap:balance]">{detail}</span> : null}
          </p>
        </div>
        {status ? <StatusMark status={status} label={t(STATUS_WORD[status])}
          analysis={analysisHint && { subject: label, evidence: [text, unit, detail].filter(Boolean).join(' '), hint: analysisHint }} /> : null}
      </div>
      <div className="@container mt-2">
        {/* A long value ("15,552.6/GB", "less than $0.01") is smaller in a narrow tile, so it stays on one line; the line height is the same. */}
        <p
          className={`ui-stat-value leading-8 font-bold tracking-tight tabular-nums [overflow-wrap:anywhere] [word-break:keep-all] ${
            text.length > 8 ? 'text-xl @min-[11rem]:text-2xl' : 'text-2xl'
          }`}
        >
          {text}
          {unit ? (
            <span className="ml-1 text-sm font-medium text-muted">{unit}</span>
          ) : null}
        </p>
        {deltaPct != null ? (
          <span className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-medium text-secondary">
            <span
              className="inline-flex items-center gap-1 font-semibold tabular-nums"
              style={symbol ? { color: `color-mix(in srgb, ${symbol.color} 75%, var(--ui-title))` } : undefined}
            >
              <TrendIcon size={14} strokeWidth={2} aria-hidden />
              {deltaPct > 0 ? '+' : ''}
              {formatNumber(deltaPct)}%
            </span>
            {compare ? <span className="break-keep font-normal text-muted">{compare}</span> : null}
          </span>
        ) : null}
        {note ? <p className="mt-1 break-keep text-xs text-muted">{note}</p> : null}
      </div>
    </div>
  );
}
