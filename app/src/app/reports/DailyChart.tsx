'use client';

// One value per day: a bar for this period and a short line for the day at the same place of the prior one.
// Boxes instead of an SVG, so that the text keeps its size on a phone and on paper. No `dark:` classes:
// the print rules turn the variables of globals.css back to light.
import { useState } from 'react';
import ChartTooltip from '@/components/charts/ChartTooltip';
import { TOKENS } from '@/lib/chart-tokens';
import { calendarDay } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { Counts, Daily, DayRow } from '@/lib/report/types';

/** Up to a week every day has its number and date. */
const FEW_DAYS = 7;
const PRIOR_COLOR = 'var(--ui-text-secondary)';

export default function DailyChart({ title, days, value, format }: {
  title: string;
  days: Daily['days'];
  /** null when the day has no such value, such as a rate without traffic. */
  value: (counts: Counts) => number | null;
  format: (n: number) => string;
}) {
  const { t, lang } = useLanguage();
  const [hovered, setHovered] = useState<number | null>(null);

  const read = (row: DayRow | undefined) => (row?.counts ? value(row.counts) : null);
  const columns = Array.from({ length: Math.max(days.current.length, days.prior.length) }, (_, i) => ({
    day: days.current[i]?.day, now: read(days.current[i]),
    priorDay: days.prior[i]?.day, before: read(days.prior[i]),
  }));
  const max = Math.max(0, ...columns.flatMap((c) => [c.now ?? 0, c.before ?? 0]));
  const few = days.current.length <= FEW_DAYS;
  const peak = columns.reduce((best, c, i) => ((c.now ?? -1) > (columns[best].now ?? -1) ? i : best), 0);
  const height = (n: number) => `${max > 0 ? (n / max) * 100 : 0}%`;
  const missing = days.current.filter((d) => d.counts === null).map((d) => calendarDay(d.day, lang));
  const grid = { gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` };
  /** Keeps a text wider than its column inside the chart. */
  const side = (i: number) => (i < columns.length / 3 ? 'left-0' : i > (columns.length * 2) / 3 ? 'right-0' : 'left-1/2 -translate-x-1/2');

  if (columns.every((c) => c.now === null && c.before === null)) {
    return (
      <figure className="flex min-w-0 flex-col gap-1.5">
        <figcaption className="ui-section-title">{title}</figcaption>
        <p className="text-sm text-muted">{t('report.none')}</p>
      </figure>
    );
  }

  const tip = hovered === null ? null : columns[hovered];
  const row = (name: string, day: string | undefined, n: number | null, color: string) => (day
    ? [{ name: `${name} (${calendarDay(day, lang)})`, value: n === null ? t('report.chart.missing') : format(n), color }] : []);

  return (
    <figure className="flex min-w-0 flex-col gap-2">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="ui-section-title">{title}</span>
        <span className="flex flex-wrap gap-x-3 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: TOKENS.chartViolet }} aria-hidden />
            {t('report.chart.current')}
          </span>
          {days.prior.length > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3" style={{ backgroundColor: PRIOR_COLOR }} aria-hidden />
              {t('report.chart.prior')}
            </span>
          )}
        </span>
      </figcaption>

      <div className="relative">
        <div role="img" aria-label={title}>
          <div className="grid min-h-4 items-end pb-0.5" style={grid}>
            {columns.map(({ day, now }, i) => (
              <div key={i} className="relative text-center text-axis tabular-nums">
                {few
                  ? (now !== null ? format(now) : day && t('report.chart.missing'))
                  : i === peak && now !== null && <span className={`absolute bottom-0 whitespace-nowrap ${side(i)}`}>{format(now)}</span>}
              </div>
            ))}
          </div>
          <div className="grid h-32" style={{ ...grid, borderBottom: '1px solid var(--ui-border)' }}>
            {columns.map(({ now, before }, i) => (
              <div
                key={i}
                data-testid="day"
                className="relative flex h-full items-end justify-center"
                onPointerEnter={() => setHovered(i)}
                onPointerLeave={() => setHovered((h) => (h === i ? null : h))}
              >
                {now !== null && (
                  <div
                    data-testid="bar"
                    className="w-4/5 max-w-10 rounded-t"
                    style={{ height: height(now), minHeight: now > 0 ? 2 : 0, backgroundColor: TOKENS.chartViolet }}
                  />
                )}
                {before !== null && (
                  <div
                    data-testid="prior"
                    className="absolute left-1/2 h-0.5 w-full max-w-12 -translate-x-1/2"
                    style={{ bottom: height(before), backgroundColor: PRIOR_COLOR }}
                  />
                )}
              </div>
            ))}
          </div>
          <div className="grid min-h-4 pt-1" style={grid}>
            {columns.map(({ day }, i) => (
              <div key={i} className={`flex text-axis whitespace-nowrap ${few ? 'justify-center' : i > columns.length - 5 ? 'justify-end' : ''}`}>
                {day && (few || i % FEW_DAYS === 0) ? calendarDay(day, lang) : null}
              </div>
            ))}
          </div>
        </div>
        {tip && (
          <div role="tooltip" className={`pointer-events-none absolute top-0 z-10 w-max max-w-full ${hovered! < columns.length / 2 ? 'right-0' : 'left-0'}`}>
            <ChartTooltip rows={[
              ...row(t('report.col.current'), tip.day, tip.now, TOKENS.chartViolet),
              ...row(t('report.col.prior'), tip.priorDay, tip.before, PRIOR_COLOR),
            ]} />
          </div>
        )}
      </div>
      {!few && missing.length > 0 && <p className="text-xs text-muted">{t('report.chart.missing')}: {missing.join(', ')}</p>}
    </figure>
  );
}
