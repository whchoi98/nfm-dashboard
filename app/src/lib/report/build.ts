// Rows of the archive queries (sql.ts) and CloudWatch series to the parts of the report. Pure.
import { BILLED_CATEGORIES, bytesToUsd } from '../analytics/cost';
import { percentile } from '../analytics/aggregate';
import { CATEGORY_ORDER } from '../chart-tokens';
import { splitCluster } from '../cluster-name';
import type { NfmSeries } from '../cw-metrics';
import type { DestCategory } from '../types';
import { addDays, startMs, type Days, type Period } from './period';
import type { ReportClusters } from './sql';
import type {
  CloudWatch, Compared, Counts, Coverage, Daily, DayRow, Gap, Namespaces, Pair, Pairs, Received,
} from './types';

type Rows = string[][];

const BUCKETS_PER_DAY = 288;
const MAX_GAPS = 20;
/** As for the windows of the other pages (`enoughParts`): with less than this a period is not compared. */
const COMPARABLE = 0.8;
const TOP = 10;

const zero = (): Counts => ({ bytes: 0, retransmissions: 0, timeouts: 0 });
const counts = (bytes: string, retransmissions: string, timeouts: string): Counts =>
  ({ bytes: Number(bytes), retransmissions: Number(retransmissions), timeouts: Number(timeouts) });
const add = (to: Counts, more: Counts) => {
  to.bytes += more.bytes;
  to.retransmissions += more.retransmissions;
  to.timeouts += more.timeouts;
};
const daysOf = ({ from, days }: Days) => Array.from({ length: days }, (_, i) => addDays(from, i));
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The clusters with too little data in this period or in the one before. */
function lackingClusters(rows: Rows, period: Period, { monitors }: ReportClusters): string[] {
  const received = new Map(rows.map(([kind, name, buckets]) => [`${kind} ${name}`, Number(buckets)]));
  const enough = (kind: string, cluster: string, days: Days | null) => !days
    || Math.max(...monitors.map(([name, of]) => (of === cluster && received.get(`${kind} ${name}`)) || 0)) >= COMPARABLE * days.days * BUCKETS_PER_DAY;
  return [...new Set(monitors.map(([, cluster]) => cluster))].sort(byText)
    .filter((cluster) => !enough('monitor', cluster, period) || !enough('before', cluster, period.prior));
}

export function buildCoverage(rows: Rows, period: Period, clusters?: ReportClusters): Coverage {
  const received = (days: Days): Received => ({
    received: rows.filter(([kind, day]) => kind === 'day' && day >= days.from && day <= days.to)
      .reduce((sum, [, , buckets]) => sum + Number(buckets), 0),
    expected: days.days * BUCKETS_PER_DAY,
  });
  const gaps: Gap[] = rows.filter(([kind]) => kind === 'gap')
    .map(([, from, buckets, until]) => ({ from: Date.parse(from), buckets: Number(buckets), until: Date.parse(until) }));
  return {
    buckets: { current: received(period), prior: period.prior && received(period.prior) },
    gaps: [...gaps].sort((a, b) => b.buckets - a.buckets || a.from - b.from).slice(0, MAX_GAPS)
      .sort((a, b) => a.from - b.from),
    gapCount: gaps.length,
    monitors: rows.filter(([kind]) => kind === 'monitor')
      .map(([, name, buckets]) => ({ name, received: Number(buckets) }))
      .sort((a, b) => byText(a.name, b.name)),
    ...(clusters ? { lacking: lackingClusters(rows, period, clusters) } : {}),
  };
}

export function buildDaily(rows: Rows, period: Period): Daily {
  const byDay = new Map<string, Counts>();
  const byCategory = new Map<DestCategory, { current: Counts; prior: Counts }>();
  const totals = { current: zero(), prior: zero() };
  for (const [day, category, ...values] of rows) {
    const c = counts(values[0], values[1], values[2]);
    const which = day >= period.from ? 'current' : 'prior';
    if (!byDay.has(day)) byDay.set(day, zero());
    add(byDay.get(day)!, c);
    const key = category as DestCategory;
    if (!byCategory.has(key)) byCategory.set(key, { current: zero(), prior: zero() });
    add(byCategory.get(key)![which], c);
    add(totals[which], c);
  }
  const list = (days: Days | null): DayRow[] =>
    (days ? daysOf(days).map((day) => ({ day, counts: byDay.get(day) ?? null })) : []);
  const compared = <T>(c: { current: T; prior: T }): Compared<T> => (period.prior ? c : { current: c.current, prior: null });
  return {
    days: { current: list(period), prior: list(period.prior) },
    totals: compared(totals),
    categories: CATEGORY_ORDER.flatMap((category) => {
      const c = byCategory.get(category);
      return c ? [{ category, ...compared(c) }] : [];
    }),
  };
}

const some = (c: Counts) => c.bytes > 0 || c.retransmissions > 0 || c.timeouts > 0;

export function buildNamespaces(rows: Rows, period: Period): Namespaces {
  const all = rows.map(([namespace, cb, cr, ct, pb, pr, pt]) => ({
    namespace, current: counts(cb, cr, ct), prior: period.prior ? counts(pb, pr, pt) : null,
  }));
  const seen = all.filter((r) => some(r.current) || (r.prior !== null && some(r.prior)));
  return {
    top: seen.sort((a, b) => b.current.bytes - a.current.bytes || byText(a.namespace, b.namespace)).slice(0, TOP),
    count: seen.length,
    options: all.map((r) => r.namespace).filter(Boolean).sort(byText),
  };
}

/** One Korean day of a pair with at least MIN_EVENTS retransmissions or timeouts. */
export interface PairDay extends Counts {
  day: string;
  /** 5-minute buckets with timeouts. */
  timeoutBuckets: number;
  /** First and last bucket of the day with such events, 0 to 287. */
  timeoutSpan: [number, number] | null;
  retransSpan: [number, number] | null;
}
/** A pair with what the action items need besides the tables. */
export interface PairRecord extends Pair {
  pods: number; days: PairDay[];
  /** With several clusters: those whose monitors reported its flows, '' when none did. */
  clusters?: string[];
}

const span = (from: string, to: string): [number, number] | null => (from === '' ? null : [Number(from), Number(to)]);

function pairDays(text: string): PairDay[] {
  return text.split(';').filter(Boolean).map((part) => {
    const [day, bytes, r, t, n, t1, t2, r1, r2] = part.split('|');
    return { day, ...counts(bytes, r, t), timeoutBuckets: Number(n), timeoutSpan: span(t1, t2), retransSpan: span(r1, r2) };
  });
}

const BILLED = [...BILLED_CATEGORIES]; // in the order of the columns of pairsSql

/**
 * Whether the prior value of a pair says something: not with a cluster that lacks data, and then not for a
 * Kubernetes name without a cluster either, nor when the same name also has one (`named`). The monitor of all
 * VPCs reports those while the cluster has no report of its own, so they come and go with it (as
 * `notComparable` of the other pages).
 */
function isCompared({ a, b, clusters }: PairRecord, lacking: string[], named: Set<string>): boolean {
  if (clusters === undefined) return lacking.length === 0;
  const isBare = (end: string) => end.startsWith('w:') && !splitCluster(end).cluster;
  return !clusters.some((c) => lacking.includes(c)) && ![a, b].some((end) => isBare(end) && (lacking.length > 0 || named.has(end)));
}

/** The pairs of the two periods as one list. `prior` is null when there is no prior period, `lacking` is that of the coverage. */
export function readPairs(current: Rows, prior: Rows | null, period: Period, lacking: string[] = []): PairRecord[] {
  const pairs = new Map<string, PairRecord>();
  const read = (rows: Rows, which: 'current' | 'prior') => {
    for (const [a, b, bytes, r, t, az, vpc, region, addresses, pods, days, clusters] of rows) {
      const key = `${a}|${b}`;
      let pair = pairs.get(key);
      if (!pair) {
        pair = {
          a, b, addresses: Number(addresses), pods: 0, billedCategory: null, billedBytes: 0, days: [],
          current: zero(), prior: period.prior ? zero() : null, usd: { current: 0, prior: period.prior ? 0 : null },
        };
        pairs.set(key, pair);
      }
      const billed = [az, vpc, region].map(Number);
      pair[which] = counts(bytes, r, t);
      pair.usd[which] = BILLED.reduce((usd, category, i) => usd + bytesToUsd(billed[i], category), 0);
      pair.days.push(...pairDays(days));
      if (clusters !== undefined) pair.clusters = [...(pair.clusters ?? []), ...clusters.split(',')];
      if (which === 'current') {
        const most = Math.max(...billed);
        pair.pods = Number(pods);
        pair.billedCategory = most > 0 ? BILLED[billed.indexOf(most)] : null;
        pair.billedBytes = billed.reduce((sum, b) => sum + b, 0);
      }
    }
  };
  read(current, 'current');
  if (period.prior && prior) read(prior, 'prior');
  const named = new Set([...pairs.values()].flatMap(({ a, b }) => [a, b]).map(splitCluster).flatMap(({ name, cluster }) => (cluster ? [name] : [])));
  return [...pairs.values()].map((pair) => {
    pair.days.sort((x, y) => byText(x.day, y.day));
    return isCompared(pair, lacking, named) ? pair : { ...pair, prior: null, usd: { ...pair.usd, prior: null } };
  });
}

export function buildPairs(records: PairRecord[]): Pairs {
  const top = (value: (p: PairRecord) => number): Pair[] => records.filter((p) => value(p) > 0)
    .sort((x, y) => value(y) - value(x) || byText(`${x.a}|${x.b}`, `${y.a}|${y.b}`))
    .slice(0, TOP)
    .map(({ days: _days, pods: _pods, clusters: _clusters, ...pair }) => pair);
  return {
    traffic: top((p) => p.current.bytes),
    retransmissions: top((p) => p.current.retransmissions),
    timeouts: top((p) => p.current.timeouts),
    cost: top((p) => p.usd.current),
    count: records.filter((p) => some(p.current)).length,
  };
}

export function buildCloudWatch(series: Record<string, NfmSeries>, period: Period): CloudWatch {
  const points = (metric: string, days: Days) => {
    const [from, until] = [startMs(days.from), startMs(addDays(days.to, 1))];
    return Object.values(series).filter((s) => s.metric === metric)
      .flatMap((s) => s.timestamps.map((time, i) => ({ at: Date.parse(time), value: s.values[i] })))
      .filter((p) => p.at >= from && p.at < until);
  };
  const both = (value: (days: Days) => number | null): Compared<number | null> =>
    ({ current: value(period), prior: period.prior && value(period.prior) });
  const rtt = (p: number) => both((days) => {
    const values = points('RoundTripTime', days).map((x) => x.value).sort((x, y) => x - y);
    return values.length > 0 ? percentile(values, p) : null;
  });
  return {
    rttP50: rtt(50),
    rttP95: rtt(95),
    degradedHours: both((days) => {
      const health = points('HealthIndicator', days);
      return health.length > 0 ? new Set(health.filter((x) => x.value > 0).map((x) => x.at)).size : null;
    }),
  };
}
