// Every table of the report once: the page, the Markdown file and the CSV files show the same rows.
import { bytesToUsd, BILLED_CATEGORIES } from '../analytics/cost';
import { savingsHint } from '../analytics/cost-explorer';
import { toCsv } from '../csv';
import { calendarDay, formatBytes, formatInteger, formatMicros, formatNumber, formatUsd } from '../format';
import type { Action, Compared, Counts, Pair } from './types';
import {
  actionDays, actionFacts, actionState, changeOf, changeText, koreanTime, pairName, percent, ratesOf, type Words,
} from './text';

export type TableId =
  | 'problems' | 'changes' | 'daily' | 'categories' | 'namespaces' | 'traffic' | 'quality' | 'retransmissions'
  | 'timeouts' | 'costCategories' | 'cost' | 'monitors' | 'gaps';

export interface Column { key: string; header: string; numeric?: boolean; /** Only for the CSV file, whose numbers have none. */ unit?: string }
/** `raw` is the value for the CSV file, neither rounded nor formatted. */
export interface Cell { text: string; raw: string | number | null }
export interface Table {
  id: TableId;
  title: string;
  columns: Column[];
  rows: Record<string, Cell>[];
  /** Its data could not be read. */
  missing: boolean;
  /** The text in place of the rows when there are none. */
  empty: string;
  /** The last row is the sum of the others. */
  total?: boolean;
  note?: string;
}

const DASH = '—';
const text = (value: string): Cell => ({ text: value, raw: value });
const isoKorea = (at: number | null) =>
  (at === null ? null : `${new Date(at + 9 * 3_600_000).toISOString().slice(0, 16)}+09:00`);

/** The functions that write one kind of value into a cell. */
function cells(w: Words) {
  const { t, lang } = w;
  const known = (value: number | null, write: (n: number) => string): Cell =>
    (value === null ? { text: DASH, raw: null } : { text: write(value), raw: value });
  return {
    bytes: (n: number | null) => known(n, formatBytes),
    count: (n: number | null) => known(n, (v) => formatInteger(v, lang)),
    rate: (n: number | null) => known(n, (v) => formatNumber(v)),
    usd: (n: number | null) => known(n, (v) => formatUsd(v, t)),
    time: (at: number | null): Cell => ({ text: koreanTime(at, lang), raw: isoKorea(at) }),
    change(value: Compared<number>, options: { rate?: boolean } = {}): Cell {
      const change = changeOf(value, options.rate ? 1 : w.scale);
      return { text: changeText(value, w, options), raw: typeof change === 'number' ? change * 100 : change && t('report.change.new') };
    },
  };
}

const field = (c: Compared<Counts>, name: keyof Counts): Compared<number> =>
  ({ current: c.current[name], prior: c.prior && c.prior[name] });

export function reportTables(w: Words): Record<TableId, Table> {
  const { t, lang, report } = w;
  const { period, coverage, daily, namespaces, pairs, actions, cloudwatch } = report;
  const cell = cells(w);
  const header = (key: string) => t(`report.col.${key}`);
  const careful = w.careful && t('report.careful');
  const monthly = period.type === 'month' && t('report.col.perDay');
  const changeHeader = (...hints: (string | false)[]) => {
    const said = hints.filter(Boolean).join(', ');
    return said ? `${header('change')} (${said})` : header('change');
  };

  const table = (id: TableId, columns: Column[], rows: Table['rows'] | null, rest: Partial<Table> = {}): Table => ({
    id, title: t(`report.table.${id}`), columns, rows: rows ?? [], missing: rows === null, empty: t('report.none'), ...rest,
  });
  /** This period, the prior one and the change, in one unit. */
  const compared = (unit?: string): Column[] => [
    { key: 'current', header: header('current'), numeric: true, unit },
    { key: 'prior', header: header('prior'), numeric: true, unit },
    { key: 'change', header: changeHeader(monthly, careful), numeric: true, unit: '%' },
  ];
  const values = (c: Compared<number>, write: (n: number | null) => Cell) =>
    ({ current: write(c.current), prior: write(c.prior), change: cell.change(c) });

  const pairRow = (p: Pair | Action) => text(pairName(p, t));
  const actionRow = (a: Action) => ({
    severity: text(t(a.severity === 'info' ? 'report.severity.info' : `anomalies.severity.${a.severity}`)),
    target: pairRow(a), fact: text(actionFacts(a, w).join(' ')), state: text(actionState(a, w)),
    first: cell.time(a.first), last: cell.time(a.last), days: { text: actionDays(a, w), raw: a.badDays || null },
  });
  const shown = (key: 'problems' | 'changes', list: unknown[], n: number) =>
    (n > list.length ? t(`report.note.${key}`, { n, shown: list.length }) : undefined);

  const events = (id: 'retransmissions' | 'timeouts') => table(id, [
    { key: 'pair', header: header('pair') }, ...compared(),
    { key: 'rate', header: header(id === 'timeouts' ? 'timeoutRate' : 'retransRate'), numeric: true },
  ], pairs && pairs[id].map((p) => ({
    pair: pairRow(p), ...values(field(p, id), cell.count), rate: cell.rate(p.current.bytes > 0 ? ratesOf(p)[id].current : null),
  })));

  const billed = daily?.categories.filter((c) => BILLED_CATEGORIES.has(c.category)) ?? [];
  const sum = (rows: Compared<Counts>[]): Compared<number> => ({
    current: rows.reduce((n, c) => n + c.current.bytes, 0),
    prior: period.prior && rows.reduce((n, c) => n + (c.prior?.bytes ?? 0), 0),
  });
  const usdOf = (bytes: Compared<number>): Compared<number> => ({
    current: bytesToUsd(bytes.current, 'INTER_AZ'), prior: bytes.prior === null ? null : bytesToUsd(bytes.prior, 'INTER_AZ'),
  });

  const savings = [...new Set(pairs?.cost.flatMap((p) => (p.billedCategory ? [t(savingsHint(p.billedCategory))] : [])))];

  return {
    problems: table('problems', ['severity', 'target', 'fact', 'state', 'first', 'last', 'days'].map((key) => ({ key, header: header(key) })),
      actions && actions.problems.map(actionRow), { note: actions ? shown('problems', actions.problems, actions.problemCount) : undefined }),
    changes: table('changes', ['target', 'fact'].map((key) => ({ key, header: header(key) })),
      actions && actions.changes.map(actionRow), { note: actions ? shown('changes', actions.changes, actions.changeCount) : undefined }),
    daily: table('daily', [
      { key: 'day', header: header('day') }, { key: 'current', header: header('bytes'), numeric: true, unit: 'bytes' },
      { key: 'priorDay', header: header('priorDay') }, { key: 'prior', header: header('prior'), numeric: true, unit: 'bytes' },
      { key: 'change', header: changeHeader(careful), numeric: true, unit: '%' },
      { key: 'retransmissions', header: header('retransRate'), numeric: true }, { key: 'timeouts', header: header('timeoutRate'), numeric: true },
    ].filter((c) => period.prior || !['priorDay', 'prior', 'change'].includes(c.key)),
    daily && Array.from({ length: Math.max(daily.days.current.length, daily.days.prior.length) }, (_, i) => {
      const [now, before] = [daily.days.current[i], daily.days.prior[i]];
      const rates = now?.counts && now.counts.bytes > 0 ? ratesOf({ current: now.counts, prior: null }) : null;
      const date = (day: string | undefined): Cell => ({ text: day ? calendarDay(day, lang) : '', raw: day ?? null });
      return {
        day: date(now?.day), current: cell.bytes(now?.counts?.bytes ?? null),
        priorDay: date(before?.day), prior: cell.bytes(before?.counts?.bytes ?? null),
        // Two single days, so without the scale of a month.
        change: now?.counts && before?.counts
          ? cell.change({ current: now.counts.bytes, prior: before.counts.bytes }, { rate: true }) : { text: DASH, raw: null },
        retransmissions: cell.rate(rates && rates.retransmissions.current), timeouts: cell.rate(rates && rates.timeouts.current),
      };
    })),
    categories: table('categories', [
      { key: 'category', header: header('category') }, ...compared('bytes'), { key: 'share', header: header('share'), numeric: true, unit: '%' },
    ], daily && [...daily.categories.map((c) => ({ name: t(`category.${c.category}`), bytes: field(c, 'bytes') })),
      { name: t('report.total'), bytes: field(daily.totals, 'bytes') }].map(({ name, bytes }) => {
      const share = daily.totals.current.bytes > 0 ? bytes.current / daily.totals.current.bytes : null;
      return { category: text(name), ...values(bytes, cell.bytes), share: share === null ? { text: DASH, raw: null } : { text: percent(share), raw: share * 100 } };
    }), { total: true }),
    namespaces: table('namespaces', [
      { key: 'namespace', header: header('namespace') }, ...compared('bytes'),
      { key: 'retransmissions', header: header('retransRate'), numeric: true }, { key: 'timeouts', header: header('timeoutRate'), numeric: true },
    ], namespaces && namespaces.top.map((n) => {
      const rates = n.current.bytes > 0 ? ratesOf(n) : null;
      return {
        namespace: text(n.namespace || t('report.namespace.none')), ...values(field(n, 'bytes'), cell.bytes),
        retransmissions: cell.rate(rates && rates.retransmissions.current), timeouts: cell.rate(rates && rates.timeouts.current),
      };
    }), { note: t('report.note.namespaces') }),
    traffic: table('traffic', [{ key: 'pair', header: header('pair') }, ...compared('bytes')],
      pairs && pairs.traffic.map((p) => ({ pair: pairRow(p), ...values(field(p, 'bytes'), cell.bytes) }))),
    quality: table('quality', [{ key: 'metric', header: header('metric') }, ...compared()], qualityRows(w), {
      note: cloudwatch === 'scoped' ? t('report.note.scoped') : undefined,
    }),
    retransmissions: events('retransmissions'),
    timeouts: events('timeouts'),
    costCategories: table('costCategories', [
      { key: 'category', header: header('category') }, { key: 'bytes', header: header('bytes'), numeric: true, unit: 'bytes' }, ...compared('USD'),
    ], daily && (billed.length === 0 ? [] : [...billed.map((c) => ({ name: t(`category.${c.category}`), bytes: field(c, 'bytes') })),
      { name: t('report.total'), bytes: sum(billed) }].map(({ name, bytes }) => ({
      category: text(name), bytes: cell.bytes(bytes.current), ...values(usdOf(bytes), cell.usd),
    }))), { total: true }),
    cost: table('cost', [
      { key: 'pair', header: header('pair') }, { key: 'category', header: header('category') },
      ...compared('USD'), { key: 'bytes', header: header('bytes'), numeric: true, unit: 'bytes' },
    ], pairs && pairs.cost.map((p) => ({
      pair: pairRow(p), category: text(p.billedCategory ? t(`category.${p.billedCategory}`) : ''),
      ...values(p.usd, cell.usd), bytes: cell.bytes(p.current.bytes),
    })), { note: savings.length > 0 ? t('report.note.savings', { list: savings.join(', ') }) : undefined }),
    monitors: table('monitors', [{ key: 'monitor', header: header('monitor') }, { key: 'received', header: header('intervals'), numeric: true }],
      coverage && coverage.monitors.map((m) => ({ monitor: text(m.name), received: cell.count(m.received) }))),
    gaps: table('gaps', [
      { key: 'from', header: header('gapFrom') }, { key: 'until', header: header('gapUntil') },
      { key: 'length', header: header('gapLength'), numeric: true, unit: 'min' },
    ], coverage && coverage.gaps.map((g) => {
      const [hours, minutes] = [Math.floor(g.buckets / 12), (g.buckets % 12) * 5];
      const length = hours === 0 ? t('report.minutes', { n: minutes })
        : minutes === 0 ? t('report.hours', { n: hours }) : t('report.hoursMinutes', { h: hours, m: minutes });
      return { from: cell.time(g.from), until: cell.time(g.until), length: { text: length, raw: g.buckets * 5 } };
    }), {
      empty: t('report.note.noGaps'),
      note: coverage && coverage.gapCount > coverage.gaps.length ? t('report.note.gaps', { n: coverage.gapCount, shown: coverage.gaps.length }) : undefined,
    }),
  };
}

/** Counts and rates of the archive, RTT and NHI of CloudWatch. What is not known is written as such. */
function qualityRows(w: Words): Table['rows'] {
  const { t, lang, report: { daily, cloudwatch, period } } = w;
  const cell = cells(w);
  const unread: Cell = { text: t('report.notRead'), raw: null };
  const row = (metric: string, value: { current: number | null; prior: number | null } | null, write: (n: number) => string, rate = true) => {
    const one = (n: number | null): Cell => (n === null ? unread : { text: write(n), raw: n });
    const full = value !== null && value.current !== null && (value.prior !== null || !period.prior);
    return {
      metric: text(metric),
      current: one(value && value.current),
      prior: period.prior ? one(value && value.prior) : { text: DASH, raw: null },
      change: full ? cell.change(value as Compared<number>, { rate }) : { text: DASH, raw: null },
    };
  };
  const rates = daily && ratesOf(daily.totals);
  const integer = (n: number) => formatInteger(n, lang);
  const rows = [
    row(t('report.metric.retransmissions'), daily && field(daily.totals, 'retransmissions'), integer, false),
    row(t('report.col.retransRate'), rates && rates.retransmissions, (n) => formatNumber(n)),
    row(t('report.metric.timeouts'), daily && field(daily.totals, 'timeouts'), integer, false),
    row(t('report.col.timeoutRate'), rates && rates.timeouts, (n) => formatNumber(n)),
  ];
  if (cloudwatch === 'scoped') return rows;
  return [
    ...rows,
    row(t('report.metric.rttP50'), cloudwatch && cloudwatch.rttP50, formatMicros),
    row(t('report.metric.rttP95'), cloudwatch && cloudwatch.rttP95, formatMicros),
    row(t('report.metric.degraded'), cloudwatch && cloudwatch.degradedHours, (n) => t('report.hours', { n }), false),
  ];
}

export function tableCsv({ columns, rows }: Table): string {
  return toCsv(
    rows.map((row) => Object.fromEntries(columns.map(({ key }) => [key, row[key].raw]))),
    columns.map(({ key, header, unit }) => ({ key, header: unit ? `${header} (${unit})` : header })),
  );
}
