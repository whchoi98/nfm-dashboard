// Pure reducers for /api/kpis and the operations home. They apply the AWS NFM traffic-summary
// semantics (§15.4: DataTransferred avg, Retransmissions/Timeouts sum,
// RoundTripTime min + nearest-rank p50/p95) fleet-wide over a getNfmMetrics()
// result keyed "<MetricName>:<monitorName>": each metric's series are first
// combined across monitors into one per-bucket array (the StatDelta sparkline),
// then reduced to the KPI value; deltaPct compares the window's halves.
import type { NfmSeries } from './cw-metrics';
import type { CollectionStatus, Coverage, DnsAggregate, FlowEdge } from './types';
import { MIN_EVENTS, percentile, ratePerGb, type Series } from './analytics/aggregate';
import { GRAIN_SWITCH_BUCKETS } from './analytics/filters';
import { splitCluster } from './cluster-name';
import { isClusterMonitor, isVpcMonitor } from './count-once';
import type { MonitorConfig } from './monitors';

export type OverviewKpiKey = 'dataTransferred' | 'retransmissions' | 'timeouts' | 'rtt';
export interface OverviewKpi {
  value: number | null;
  deltaPct: number | null;
  spark: number[];
}
export interface OverviewKpis {
  kpis: Record<OverviewKpiKey, OverviewKpi>;
  rttP50: number | null;
  rttP95: number | null;
  nhi: number | null;
  /** Clusters without enough data in the range, which the changes leave out; absent when there are none. */
  notCompared?: string[];
}

/** DataTransferred of everything as one line, and the same hours a day or a week before on its time axis. */
export interface TrafficTotal {
  points: Series['points'];
  daysBefore: 1 | 7;
  /** null when CloudWatch could not be read. */
  before: Series['points'] | null;
  /** The clusters, or monitors without one, that `before` lacks: it is lower for that reason. */
  notBefore: string[];
}

/** /api/kpis: the KPIs of the selected range, in numbers and codes only. */
export type KpisPayload = OverviewKpis & {
  buckets: number;
  traffic: Series[]; // DataTransferred per monitor, bytes per 5 minutes
  total: TrafficTotal;
  status: CollectionStatus | null; // null = nothing collected yet
  coverage: Coverage | null;
  metricsAvailable: boolean; // false when a CloudWatch read failed
};

// Lab-scale reliability status thresholds shared by the overview KPI tiles and
// the /monitors card health chips (heuristics like the cost tab's WARN/DANGER_USD
// — revisit after observing real data).
export const RETRANS_WARN = 1_000;
export const RETRANS_DANGER = 10_000;
export const TIMEOUT_WARN = 1;
export const TIMEOUT_DANGER = 100;

/**
 * Tile status over a range of `buckets` 5-min buckets. The thresholds above are
 * for 1 h (12 buckets) and event sums grow with the range, so they scale with it.
 * Fewer than MIN_EVENTS events are never a problem.
 */
export function kpiStatus(
  value: number | null,
  warn: number,
  danger: number,
  buckets: number,
): 'ok' | 'warn' | 'danger' | undefined {
  if (value === null) return undefined;
  if (value < MIN_EVENTS) return 'ok';
  const scale = buckets / 12;
  return value >= danger * scale ? 'danger' : value >= warn * scale ? 'warn' : 'ok';
}

const HOUR_MS = 3_600_000;

/** The part of the points that a monitor must have in each of two windows to count in a comparison. */
const ENOUGH = 0.8;

const openHourStart = (now: number) => Math.floor(now / HOUR_MS) * HOUR_MS;

const FIVE_MINUTES_MS = 300_000;
/** CloudWatch gets the values of a minute up to two minutes after it (measured on 2027-01-02), and one is to spare. */
const LATE_MS = 180_000;

function until(metrics: Record<string, NfmSeries>, end: number): Record<string, NfmSeries> {
  return Object.fromEntries(Object.entries(metrics).map(([key, s]) => {
    const keep = s.timestamps.map((t) => Date.parse(t) < end);
    return [key, {
      ...s,
      timestamps: s.timestamps.filter((_, i) => keep[i]),
      values: s.values.filter((_, i) => keep[i]),
    }];
  }));
}

/** The series without the hour in progress, whose partial sum would look like a sudden drop. */
export const closedHours = (metrics: Record<string, NfmSeries>, now: number) => until(metrics, openHourStart(now));

/** The same for a line over time at either grain: without the five minutes in progress, too. */
export const finishedValues = (metrics: Record<string, NfmSeries>, now: number, hourly: boolean) =>
  (hourly ? closedHours(metrics, now) : until(metrics, now - LATE_MS - FIVE_MINUTES_MS + 1));

/** DataTransferred as one chart series per monitor, by name, points ascending. */
export function trafficByMonitor(metrics: Record<string, NfmSeries>): Series[] {
  return Object.values(metrics)
    .filter((s) => s.metric === 'DataTransferred')
    .map((s) => ({
      label: s.monitor,
      points: s.timestamps
        .map((t, i) => ({ t, v: s.values[i] }))
        .sort((a, b) => a.t.localeCompare(b.t)),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]) => (xs.length === 0 ? 0 : sum(xs) / xs.length);

/**
 * One point per time bucket for `metric`, combined across ALL monitors and
 * sorted by timestamp asc. Counters (bytes/retrans/timeouts) combine with
 * 'sum' (fleet total per bucket); RTT combines with 'min' (§15.4 best-case).
 * A sum counts the traffic of a cluster once: its monitor is left out where the
 * monitor that contains it (`within` in the configuration) has a value.
 * While no monitor says what contains it, the names and the values are all there
 * is to decide by: a cluster monitor is left out where the VPC monitor has at
 * least its value, so a small cluster outside of the VPC monitor is missing.
 */
function combinedPoints(
  metrics: Record<string, NfmSeries>,
  metric: string,
  combine: 'sum' | 'min',
  config: MonitorConfig[] = [],
): Series['points'] {
  const byBucket = new Map<string, number>();
  const all = Object.values(metrics).filter((s) => s.metric === metric);
  const within = new Map(config.flatMap((m) => (m.within ? [[m.name, m.within] as const] : [])));
  const times = new Map(all.map((s) => [s.monitor, new Set(s.timestamps)]));
  const wide = new Map<string, number>();
  for (const s of all) if (isVpcMonitor(s.monitor)) s.timestamps.forEach((t, i) => wide.set(t, s.values[i]));
  const isContained = (monitor: string, t: string, v: number) => (within.size
    ? times.get(within.get(monitor) ?? '')?.has(t) ?? false
    : isClusterMonitor(monitor) && v <= (wide.get(t) ?? -1));
  for (const s of all) {
    s.timestamps.forEach((t, i) => {
      const v = s.values[i];
      if (combine === 'sum' && isContained(s.monitor, t, v)) return;
      const prev = byBucket.get(t);
      byBucket.set(t, prev == null ? v : combine === 'sum' ? prev + v : Math.min(prev, v));
    });
  }
  return [...byBucket.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([t, v]) => ({ t, v }));
}

/** The values of combinedPoints. */
export const combineAcrossMonitors = (...args: Parameters<typeof combinedPoints>): number[] => combinedPoints(...args).map((p) => p.v);

/** `earlier` holds the values of the same hours `daysBefore`, or null when they could not be read. */
export function trafficTotal(
  metrics: Record<string, NfmSeries>,
  earlier: Record<string, NfmSeries> | null,
  daysBefore: 1 | 7,
  config: MonitorConfig[],
): TrafficTotal {
  const points = combinedPoints(metrics, 'DataTransferred', 'sum', config);
  if (!earlier) return { points, daysBefore, before: null, notBefore: [] };
  const later = (t: string) => new Date(Date.parse(t) + daysBefore * 24 * HOUR_MS).toISOString();
  const count = (source: Record<string, NfmSeries>, monitor: string) => source[`DataTransferred:${monitor}`]?.timestamps.length ?? 0;
  // The traffic of a cluster inside another monitor is in that one, where it is counted.
  const isInside = ({ within }: MonitorConfig) => within !== null && config.some((m) => m.name === within);
  const notBefore = config.filter((m) => !isInside(m) && count(earlier, m.name) < count(metrics, m.name) * ENOUGH).map((m) => m.cluster ?? m.name);
  return {
    points, daysBefore,
    before: combinedPoints(earlier, 'DataTransferred', 'sum', config).map(({ t, v }) => ({ t: later(t), v })),
    notBefore: [...new Set(notBefore)].sort(),
  };
}

/**
 * Latest-half mean vs prior-half mean of the combined window, as a signed %
 * (odd lengths put the middle bucket in the latest half). null when there are
 * fewer than 2 buckets or the prior-half mean is 0 (no baseline to divide by).
 */
export function halfWindowDeltaPct(values: number[]): number | null {
  const mid = Math.floor(values.length / 2);
  if (mid === 0) return null;
  const prior = mean(values.slice(0, mid));
  if (prior === 0) return null;
  return ((mean(values.slice(mid)) - prior) / prior) * 100;
}

/** `values` feed the KPI value; `spark` (the same, or less the open hour) the trend, `compared` its change. */
function kpiOf(
  values: number[],
  spark: number[],
  compared: number[],
  reduce: (xs: number[]) => number,
): OverviewKpi {
  return {
    value: values.length ? reduce(values) : null,
    deltaPct: halfWindowDeltaPct(compared),
    spark,
  };
}

/**
 * The monitors of clusters that have just started or stopped: the change between the halves of the range
 * would show the monitor and not the traffic. A cluster inside another monitor needs no look, as that one
 * has its traffic. Up to 3 h the newest value may still be missing.
 */
function unsteadyMonitors(metrics: Record<string, NfmSeries>, config: MonitorConfig[], hourly: boolean): MonitorConfig[] {
  if (config.filter((m) => m.cluster).length < 2) return [];
  const traffic = new Map(Object.values(metrics).filter((s) => s.metric === 'DataTransferred').map((s) => [s.monitor, new Set(s.timestamps)]));
  const axis = [...new Set([...traffic.values()].flatMap((times) => [...times]))].sort();
  const mid = Math.floor(axis.length / 2);
  const [earlier, later] = [axis.slice(0, mid), axis.slice(mid)];
  return config.filter((m) => {
    const times = m.cluster && !m.within ? traffic.get(m.name) : undefined;
    if (!times) return false;
    const has = (points: string[]) => points.filter((t) => times.has(t)).length;
    return has(earlier) < earlier.length * ENOUGH
      || has(later) + (hourly || times.has(later.at(-1)!) ? 0 : 1) < later.length * ENOUGH;
  });
}

export interface ErrorRatePoint { t: string; retransRate: number; timeoutRate: number; }

/**
 * Point a flow bucket belongs to on a window's time axis. Up to 3h it is the
 * 5-min bucket itself. Above that, closed hours are hourly rows and the newest
 * ones raw, so both are summed per hour; the hour in progress is null, as a
 * partial sum would look like a sudden drop.
 */
export function bucketGrouper(buckets: number, now: number): (bucket: string) => string | null {
  if (buckets <= GRAIN_SWITCH_BUCKETS) return (bucket) => bucket;
  const openHour = openHourStart(now);
  const seen = new Map<string, string | null>(); // a window repeats each bucket thousands of times
  return (bucket) => {
    let point = seen.get(bucket);
    if (point === undefined) {
      const hour = Math.floor(Date.parse(bucket) / HOUR_MS) * HOUR_MS;
      point = hour >= openHour ? null : new Date(hour).toISOString().replace(/\.\d+Z/, 'Z');
      seen.set(bucket, point);
    }
    return point;
  };
}

/**
 * Golden-signal strip: fleet retransmission/timeout RATE (events per GB,
 * shared ratePerGb guard) from the flows window, ascending by time. Without
 * `window` the points are the flows' own buckets; with it they follow
 * bucketGrouper.
 */
export function errorRateSeries(
  flows: FlowEdge[],
  window?: { buckets: number; now: number },
): ErrorRatePoint[] {
  const pointOf = bucketGrouper(window?.buckets ?? 0, window?.now ?? 0);
  const byPoint = new Map<string, { bytes: number; retrans: number; timeouts: number }>();
  for (const f of flows) {
    const t = pointOf(f.bucket);
    if (t === null) continue;
    let b = byPoint.get(t);
    if (!b) { b = { bytes: 0, retrans: 0, timeouts: 0 }; byPoint.set(t, b); }
    if (f.metric === 'DATA_TRANSFERRED') b.bytes += f.value;
    else if (f.metric === 'RETRANSMISSIONS') b.retrans += f.value;
    else if (f.metric === 'TIMEOUTS') b.timeouts += f.value;
  }
  return [...byPoint.entries()]
    .sort(([x], [y]) => x.localeCompare(y))
    .map(([t, v]) => ({ t, retransRate: ratePerGb(v.retrans, v.bytes), timeoutRate: ratePerGb(v.timeouts, v.bytes) }));
}

/**
 * KPI block: 4 KPIs + pooled RTT percentiles + worst-latest NHI. With `hourly`
 * the points are hours and the one in progress is left out of the trends and
 * the DataTransferred mean. It stays in the event sums, and in RTT, where part
 * of an hour is still a valid sample. `monitors` says which monitors overlap,
 * and which clusters the changes leave out (`notCompared`).
 */
export function buildOverviewKpis(
  metrics: Record<string, NfmSeries>,
  opts: { hourly?: boolean; now?: number; monitors?: MonitorConfig[] } = {},
): OverviewKpis {
  const closed = opts.hourly ? closedHours(metrics, opts.now ?? Date.now()) : metrics;
  const unsteady = unsteadyMonitors(closed, opts.monitors ?? [], opts.hourly ?? false);
  const left = new Set(unsteady.map((m) => m.name));
  const steady = left.size ? Object.fromEntries(Object.entries(closed).filter(([, s]) => !left.has(s.monitor))) : closed;
  const kpi = (
    metric: string,
    combine: 'sum' | 'min',
    reduce: (xs: number[]) => number,
    source = metrics,
  ) => kpiOf(
    combineAcrossMonitors(source, metric, combine, opts.monitors),
    combineAcrossMonitors(closed, metric, combine, opts.monitors),
    combineAcrossMonitors(steady, metric, combine, opts.monitors),
    reduce,
  );
  // Percentiles pool every raw RTT sample (per monitor+bucket), matching the
  // per-monitor trafficSummary(); the KPI value/spark use per-bucket minima.
  const rttPool = Object.values(metrics)
    .filter((s) => s.metric === 'RoundTripTime')
    .flatMap((s) => s.values)
    .sort((a, b) => a - b);
  // Network Health Indicator: worst (max) latest value across monitors (0 = healthy).
  const nhiLatest = Object.values(metrics)
    .filter((s) => s.metric === 'HealthIndicator' && s.values.length > 0)
    .map((s) => s.values[s.values.length - 1]);
  return {
    kpis: {
      dataTransferred: kpi('DataTransferred', 'sum', mean, closed),
      retransmissions: kpi('Retransmissions', 'sum', sum),
      timeouts: kpi('Timeouts', 'sum', sum),
      rtt: kpi('RoundTripTime', 'min', (xs) => Math.min(...xs)),
    },
    rttP50: rttPool.length ? percentile(rttPool, 50) : null,
    rttP95: rttPool.length ? percentile(rttPool, 95) : null,
    nhi: nhiLatest.length ? Math.max(...nhiLatest) : null,
    ...(unsteady.length ? { notCompared: unsteady.map((m) => m.cluster!).sort() } : {}),
  };
}

/** Fleet DNS failure fraction (nxdomain+servfail over total); null when DNS is off or no queries. */
export function dnsFleetFailRate(dns: DnsAggregate | null): number | null {
  if (!dns || !dns.enabled) return null;
  const total = dns.failures.reduce((s, x) => s + x.total, 0);
  if (total === 0) return null;
  const fails = dns.failures.reduce((s, x) => s + x.nxdomain + x.servfail, 0);
  return fails / total;
}

/** The one judgement of a DNS failure rate (0..1), for the home and the DNS tab. */
export function dnsFailStatus(rate: number | null | undefined): 'ok' | 'warn' | 'danger' | undefined {
  if (rate == null) return undefined;
  return rate >= 0.05 ? 'danger' : rate >= 0.01 ? 'warn' : 'ok';
}

/**
 * Whether the DNS figures hold the queries of a cluster: not every cluster has a query log. An older
 * collector does not say which ones do.
 */
export const dnsCovers = (dns: DnsAggregate, cluster: string): boolean =>
  cluster === 'all' || !dns.clusters || dns.clusters.includes(cluster);

/** `off`: no query log at all. `uncollected`: none of this cluster. `quiet`: a log without a query in the counted time. */
export type DnsState = 'off' | 'uncollected' | 'quiet' | 'data';
export function dnsState(dns: DnsAggregate, cluster: string): DnsState {
  if (!dnsCovers(dns, cluster)) return 'uncollected';
  if (dns.enabled) return 'data';
  return cluster !== 'all' && dns.clusters ? 'quiet' : 'off';
}

/** The Resolver log alone: without the answers from the cache of CoreDNS, names inside the cluster and response times. */
export const dnsFromResolver = ({ bySource }: DnsAggregate): boolean =>
  !!bySource && bySource.coredns.count === 0 && bySource.resolver.count > 0;

/** Of all clusters together, those with response times when not all of them have some: only a CoreDNS log does. */
export function dnsTimedIn({ byCluster = [] }: DnsAggregate, clusters: string[]): string[] {
  const timed = byCluster.flatMap(({ cluster, p95 }) => (cluster && p95 !== null ? [cluster] : []));
  return timed.length < clusters.length ? timed : [];
}

export interface DnsFailureRow {
  key: string;
  label: string;
  /** The namespace or the address, and its cluster where the figures are those of several. */
  name: string;
  cluster: string | null;
  isClientIp: boolean;
  failures: number;
  failRate: number; // 0..1
}

const IP_ADDRESS = /^(\d{1,3}(\.\d{1,3}){3}|[0-9a-f.]*:[0-9a-f:.]*)$/i;
export const isIpAddress = (v: string) => IP_ADDRESS.test(v);

/**
 * DNS sources with failures, the most failed responses first. The collector keys a
 * source by the queried namespace, else by the client IP.
 */
export function dnsFailureRows(dns: DnsAggregate, limit = 8): DnsFailureRow[] {
  return dns.failures
    .map((f) => {
      const source = splitCluster(f.key);
      return { key: f.key, label: f.label, ...source, isClientIp: isIpAddress(source.name),
        failures: f.nxdomain + f.servfail, failRate: f.failRate };
    })
    .filter((r) => r.failures > 0)
    .sort((a, b) => b.failures - a.failures || a.key.localeCompare(b.key))
    .slice(0, limit);
}
