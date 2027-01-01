// The figures of an answer in words. The chat window, the saved files and the text that the model
// reads all come from here, so a number looks the same in all of them.
import {
  entityLabel, formatBytes, formatDateTime, formatInteger, formatMicros, formatNumber, formatRate, formatUsd,
} from '../format';
import { anomalyValuesText, type Measured } from '../analytics/anomalies';
import { signalText } from '../analytics/signal-text';
import type { AttentionSignal } from '../analytics/attention';
import { withCluster } from '../cluster-name';
import type { Lang } from '../i18n/lang';
import type { T } from '../i18n/translate';
import { daySpan, pairName } from '../report/text';
import type { Ends } from '../report/types';
import { fullName } from '../topology-map/card-text';
import type { FigureCard, Figures, FigureUnit, FigureValue } from './types';

/** Of a missing value and of one that is not of its unit. */
const DASH = formatNumber(null);

const NUMBERS: Partial<Record<FigureUnit, (v: number, t: T, lang: Lang) => string>> = {
  bytes: (v) => formatBytes(v),
  count: (v, _, lang) => formatInteger(v, lang),
  // The heading of its column says "per GB".
  perGb: (v) => formatNumber(v),
  rate: (v) => formatRate(v),
  micros: (v) => formatMicros(v),
  millis: (v) => `${formatNumber(v)} ms`,
  usd: (v, t) => formatUsd(v, t),
  share: (v) => `${formatNumber(v * 100)}%`,
  change: (v, t) => (v === 0 ? t('insights.movers.flat')
    : t(v > 0 ? 'insights.movers.up' : 'insights.movers.down', { pct: formatNumber(Math.abs(v)) })),
  age: (v, t) => t('system.v.sinceCollect', { min: Math.floor(v / 60) }),
  health: (v, t) => t(v > 0 ? 'monitors.nhiDegraded' : 'monitors.nhiHealthy'),
  flag: (v, t) => t(v > 0 ? 'agents.yes' : 'agents.no'),
};
const TEXTS: Partial<Record<FigureUnit, (v: string, t: T, lang: Lang) => string>> = {
  text: (v) => v,
  label: (v, t) => entityLabel(v, t),
  category: (v, t) => t(`category.${v}`),
  severity: (v, t) => t(`anomalies.severity.${v}`),
  status: (v, t) => t(`graph.status.${v}`),
  clusterState: (v, t) => t(`clusters.state.${v}`),
  time: (v, _, lang) => formatDateTime(v, lang),
};
/** Values read from left to right; everything else is a number and stands at the right. */
const LEFT: FigureUnit[] = ['text', 'label', 'card', 'ends', 'category', 'severity', 'status', 'clusterState', 'signals', 'anomaly', 'health', 'flag'];

export function figureText(unit: FigureUnit, value: FigureValue, t: T, lang: Lang): string {
  if (unit === 'change' && value === null) return t('insights.movers.new');
  if (unit === 'health' && value === null) return t('status.unknown');
  if (typeof value === 'number') return NUMBERS[unit]?.(value, t, lang) ?? DASH;
  if (typeof value === 'string') return (value && TEXTS[unit]?.(value, t, lang)) || DASH;
  if (unit === 'signals' && Array.isArray(value)) return value.map((s: AttentionSignal) => signalText(t, s)).join('; ');
  if (unit === 'ends' && value) return pairName(value as Ends, t);
  if (unit === 'anomaly' && value) return anomalyValuesText(value as Measured, t);
  if (unit === 'card' && value) {
    const card = value as FigureCard;
    const name = fullName(t, card);
    return card.cluster === null ? `${name} (${t('chat.figures.clusterUnknown')})` : withCluster(name, card.cluster);
  }
  return DASH;
}

export interface FigureView {
  /** What it is, the period and the filters. */
  caption: string;
  facts: { label: string; text: string }[];
  tables: { title: string; columns: { label: string; numeric: boolean }[]; rows: string[][]; more: string | null }[];
  notes: string[];
  /** What stands in place of the rows of an empty table. */
  empty: string;
}

const PERIODS = { hourPair: 'home.basis.hourPair', latest: 'chat.figures.latest' };
const periodText = (period: Figures['period'], t: T, lang: Lang) => (typeof period === 'object' ? daySpan(period, { t, lang })
  : t(period === 'hourPair' || period === 'latest' ? PERIODS[period] : `filter.range.${period}`));

/** `times: false` leaves out points in time: only the browser knows the time zone of the reader. */
export function figureView(figures: Figures, t: T, lang: Lang, { times = true }: { times?: boolean } = {}): FigureView {
  const { period, cluster, namespace, category } = figures;
  return {
    caption: [
      t('chat.figures.title'),
      periodText(period, t, lang),
      cluster && t('chat.figures.cluster', { name: cluster }),
      namespace && t('chat.figures.namespace', { name: namespace }),
      category && t(`category.${category}`),
    ].filter(Boolean).join(', '),
    facts: figures.facts.filter((f) => times || f.unit !== 'time')
      .map(({ labelKey, unit, value }) => ({ label: t(labelKey), text: figureText(unit, value, t, lang) })),
    tables: figures.tables.map(({ titleKey, columns, rows, total }) => ({
      title: t(titleKey),
      columns: columns.map((c) => ({ label: t(c.labelKey), numeric: !LEFT.includes(c.unit) })),
      rows: rows.map((row) => row.map((value, i) => figureText(columns[i].unit, value, t, lang))),
      more: total === null ? t('chat.figures.top', { n: rows.length })
        : total > rows.length ? t('chat.figures.more', { n: total - rows.length }) : null,
    })),
    notes: figures.notes.map((n) => t(n.key, n.params)),
    empty: t('chat.figures.empty'),
  };
}

const escapeCell = (text: string) => text.replace(/\|/g, '\\|');
/** For a file that a Markdown viewer reads: a name such as "*.a_b" stays as it is. */
export const escapeMarkdown = (text: string) => text.replace(/[\\`*_~[\]<>|&#]/g, '\\$&');

/** The model reads the text itself, so by default only the cells are kept apart. */
export function figuresMarkdown(view: FigureView, escape: (text: string) => string = escapeCell): string {
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
  return [
    escape(view.caption),
    view.facts.map((f) => `- ${escape(f.label)}: ${escape(f.text)}`).join('\n'),
    ...view.tables.flatMap(({ title, columns, rows, more }) => [
      `**${escape(title)}**`,
      rows.length ? [
        line(columns.map((c) => escape(c.label))),
        line(columns.map((c) => (c.numeric ? '---:' : '---'))),
        ...rows.map((row) => line(row.map(escape))),
      ].join('\n') : view.empty,
      more,
    ]),
    ...view.notes.map(escape),
  ].filter(Boolean).join('\n\n');
}
