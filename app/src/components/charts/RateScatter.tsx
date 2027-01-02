'use client';
// Traffic against the events per GB, one mark per target, on logarithmic axes: both reach over many powers
// of ten. Drawn in percent, so that it needs no size. The marks differ in shape and not only in color.
import { useState } from 'react';
import { LINK_COLORS, ZTD_OVERRIDES } from '@/lib/chart-tokens';
import { formatBytes, formatCount, formatInteger, formatRate } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { logScale } from '@/lib/log-scale';
import { useTheme } from '@/lib/theme/ThemeContext';
import HoverTip from './HoverTip';

export interface RateMark {
  key: string;
  label: string;
  bytes: number;
  events: number;
  /** Events per GB, above 0. */
  rate: number;
  /** null for a target that is not in the list of anomalies. */
  status: 'critical' | 'warn' | null;
}

const SHAPES = {
  critical: 'M0 -6L6 0L0 6L-6 0Z',
  warn: 'M0 -5.5L5.5 4.5H-5.5Z',
  none: 'M-3.5 0a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0 -7 0',
};
const RANK = { critical: 2, warn: 1, none: 0 };
const WORDS = { critical: 'anomalies.severity.critical', warn: 'anomalies.severity.warn', none: 'anomalies.chart.notAnomaly' } as const;
type Look = keyof typeof SHAPES;
const lookOf = (mark: RateMark): Look => mark.status ?? 'none';
const rateTick = (v: number) => (v < 1 ? String(v) : formatCount(v));

export default function RateScatter({ marks, threshold, minBytes, eventsLabel, label, onSelect }: {
  marks: RateMark[];
  /** Events per GB. */
  threshold: number;
  /** The traffic that a critical rate needs. */
  minBytes: number;
  /** What the events are. */
  eventsLabel: string;
  /** Says to a screen reader what the chart is and where its values are in words. */
  label: string;
  /** For the marks with a status. */
  onSelect: (key: string) => void;
}) {
  const { t, lang } = useLanguage();
  const { theme } = useTheme();
  const [over, setOver] = useState<string | null>(null);
  const colors: Record<Look, string> = { critical: LINK_COLORS[theme].danger, warn: LINK_COLORS[theme].warn, none: ZTD_OVERRIDES[theme].neutral };
  const x = logScale([...marks.map((m) => m.bytes), minBytes], 6);
  const y = logScale([...marks.map((m) => m.rate), threshold], 6);
  // The last one is on top.
  const ordered = [...marks].sort((a, b) => RANK[lookOf(a)] - RANK[lookOf(b)] || a.rate - b.rate);
  const shown = marks.find((m) => m.key === over);
  const mark = (look: Look) => <path d={SHAPES[look]} fill={colors[look]} stroke="var(--ui-card-solid)" />;

  return (
    <div>
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {(['critical', 'warn', 'none'] as const).map((look) => (
          <li key={look} className="flex items-center gap-1.5">
            <svg width={14} height={14} viewBox="-7 -7 14 14" aria-hidden>{mark(look)}</svg>
            {t(WORDS[look])}
          </li>
        ))}
      </ul>
      <p className="mb-2 text-axis">{t('anomalies.chart.perGb', { metric: eventsLabel })}</p>
      <div className="relative ml-12 mr-3 h-64">
        <svg role="img" aria-label={label} className="size-full overflow-visible">
          {y.ticks.map((v) => (
            <g key={v}>
              <line x1="0" x2="100%" y1={`${100 - y.at(v)}%`} y2={`${100 - y.at(v)}%`} stroke="currentColor" strokeOpacity={0.08} />
              <text x={-8} y={`${100 - y.at(v)}%`} dy="0.35em" textAnchor="end" fontSize={11} fill="var(--ui-text-muted)">{rateTick(v)}</text>
            </g>
          ))}
          {x.ticks.map((v) => (
            <text key={v} x={`${x.at(v)}%`} y="100%" dy="1.5em" textAnchor="middle" fontSize={11} fill="var(--ui-text-muted)">{formatBytes(v)}</text>
          ))}
          <line x1={`${x.at(minBytes)}%`} x2={`${x.at(minBytes)}%`} y1="0" y2="100%" stroke="currentColor" strokeOpacity={0.35} strokeDasharray="2 4" />
          <line x1="0" x2="100%" y1={`${100 - y.at(threshold)}%`} y2={`${100 - y.at(threshold)}%`} stroke="currentColor" strokeOpacity={0.5} strokeDasharray="6 4" />
          {ordered.map((m) => (
            <svg
              key={m.key}
              data-testid={`rate-point-${m.key}`}
              data-status={m.status ?? undefined}
              x={`${x.at(m.bytes)}%`}
              y={`${100 - y.at(m.rate)}%`}
              className={`overflow-visible ${m.status ? 'cursor-pointer' : ''}`}
              onPointerEnter={() => setOver(m.key)}
              onPointerLeave={() => setOver(null)}
              onClick={m.status ? () => onSelect(m.key) : undefined}
            >
              {/* Larger than the mark, to meet it easily. */}
              <circle r={9} fill="transparent" />
              {mark(lookOf(m))}
            </svg>
          ))}
          <text x="100%" y={`${100 - y.at(threshold)}%`} dy="-0.5em" textAnchor="end" fontSize={11} fill="var(--ui-text-muted)" className="pointer-events-none">
            {t('anomalies.chart.threshold', { value: threshold })}
          </text>
        </svg>
        {shown ? (
          <HoverTip x={x.at(shown.bytes)} y={100 - y.at(shown.rate)} above={y.at(shown.rate) < 50} title={shown.label} rows={[
            { name: t('anomalies.chart.rate'), value: formatRate(shown.rate) },
            { name: eventsLabel, value: formatInteger(shown.events, lang) },
            { name: t('metric.DATA_TRANSFERRED'), value: formatBytes(shown.bytes) },
          ]} />
        ) : null}
      </div>
      <p className="mt-6 text-right text-axis">{t('metric.DATA_TRANSFERRED')}</p>
    </div>
  );
}
