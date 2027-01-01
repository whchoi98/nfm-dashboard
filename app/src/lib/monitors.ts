// Pure aggregation helpers for the per-monitor pages (/api/monitors and
// /api/monitors/[name]). They reduce a getNfmMetrics() result — keyed
// "<MetricName>:<monitorName>" — following the AWS NFM traffic-summary
// semantics: DataTransferred avg, Retransmissions/Timeouts sum,
// RoundTripTime min (+ nearest-rank p50/p95).
import type { NfmSeries } from './cw-metrics';
import { percentile } from './analytics/aggregate';

export interface MonitorListItem {
  name: string;
  cluster?: string;
  nhi: number | null;
  dataTransferred: number;
  /** Window sums, matching MonitorTraffic.retransmissionsSum/timeoutsSum semantics. */
  retransmissions: number;
  timeouts: number;
  spark: number[];
  /** Configured, but CloudWatch has no metric of it in the window. */
  noData?: true;
}

export interface MonitorTraffic {
  dataTransferredAvg: number;
  retransmissionsSum: number;
  timeoutsSum: number;
  rttMin: number | null;
  rttP50: number | null;
  rttP95: number | null;
}

export interface SeriesPoints {
  label: string;
  points: { t: string; v: number }[];
}

export interface MonitorDetail {
  name: string;
  nhi: number | null;
  traffic: MonitorTraffic;
  nhiTimeline: SeriesPoints;
  dataSeries: SeriesPoints;
  monitorArn?: string;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]) => (xs.length === 0 ? 0 : sum(xs) / xs.length);

/** Latest (most recent) value of a series, or null when absent/empty. */
function latestValue(s?: NfmSeries): number | null {
  if (!s || s.values.length === 0) return null;
  return s.values[s.values.length - 1];
}

function toPoints(s?: NfmSeries): { t: string; v: number }[] {
  return (s?.timestamps ?? []).map((t, i) => ({ t, v: s!.values[i] }));
}

export interface MonitorConfig {
  name: string;
  /** The EKS cluster it watches; null for a monitor of VPCs. */
  cluster: string | null;
  /** The monitor that already contains the traffic of this one. */
  within: string | null;
}

/** `MONITORS` env: "name=cluster=containing monitor,…", the last two parts optional. */
export const parseMonitorConfig = (env?: string): MonitorConfig[] =>
  (env ?? '').split(',').flatMap((part) => {
    const [name, cluster, within] = part.split('=').map((x) => x.trim());
    return name ? [{ name, cluster: cluster || null, within: within || null }] : [];
  });

/** The same as a name→cluster map. */
export const parseMonitorsEnv = (env?: string): Record<string, string> =>
  Object.fromEntries(parseMonitorConfig(env).flatMap(({ name, cluster }) => (cluster ? [[name, cluster]] : [])));

/** The clusters that are collected, each once, by name. */
export const clusterNames = (env?: string): string[] =>
  [...new Set(Object.values(parseMonitorsEnv(env)))].sort();

/** The cluster to put on names (countOnce); undefined with a single cluster, where there is nothing to tell apart. */
export function clusterNamer(env?: string): ((monitor: string) => string | undefined) | undefined {
  if (clusterNames(env).length < 2) return undefined;
  const clusters = new Map(Object.entries(parseMonitorsEnv(env)));
  return (monitor) => clusters.get(monitor);
}

/**
 * The metrics of the monitors that count: those of the configuration, or of one cluster. CloudWatch also
 * has the ones that somebody else made, whose flows nobody collects. Without a configuration all count.
 */
export function metricsOf(metrics: Record<string, NfmSeries>, config: MonitorConfig[], cluster?: string | null): Record<string, NfmSeries> {
  const one = cluster && cluster !== 'all';
  if (!one && !config.length) return metrics;
  const names = new Set(config.filter((m) => !one || m.cluster === cluster).map((m) => m.name));
  return Object.fromEntries(Object.entries(metrics).filter(([, s]) => names.has(s.monitor)));
}

/** /api/monitors payload: one row per monitor, sorted by dataTransferred desc. One without a value is last, also when it is only `configured`. */
export function buildMonitorList(
  metrics: Record<string, NfmSeries>,
  clusters: Record<string, string> = {},
  configured: MonitorConfig[] = [],
): MonitorListItem[] {
  // CloudWatch lists a metric for two weeks after its last value: a series without one is no data.
  const measured = new Set(Object.values(metrics).filter((s) => s.values.length).map((s) => s.monitor));
  return [...new Set([...Object.values(metrics).map((s) => s.monitor), ...configured.map((m) => m.name)])]
    .map((name) => {
      const data = metrics[`DataTransferred:${name}`];
      const item: MonitorListItem = {
        name,
        nhi: latestValue(metrics[`HealthIndicator:${name}`]),
        dataTransferred: sum(data?.values ?? []),
        retransmissions: sum(metrics[`Retransmissions:${name}`]?.values ?? []),
        timeouts: sum(metrics[`Timeouts:${name}`]?.values ?? []),
        spark: data?.values ?? [],
      };
      if (clusters[name]) item.cluster = clusters[name];
      if (!measured.has(name)) item.noData = true;
      return item;
    })
    .sort((a, b) => Number(!!a.noData) - Number(!!b.noData) || b.dataTransferred - a.dataTransferred);
}

/** Traffic-summary reducer: avg / sum / sum / min (+ p50/p95); RTT null without samples. */
export function trafficSummary(metrics: Record<string, NfmSeries>, name: string): MonitorTraffic {
  const rtt = [...(metrics[`RoundTripTime:${name}`]?.values ?? [])].sort((a, b) => a - b);
  return {
    dataTransferredAvg: mean(metrics[`DataTransferred:${name}`]?.values ?? []),
    retransmissionsSum: sum(metrics[`Retransmissions:${name}`]?.values ?? []),
    timeoutsSum: sum(metrics[`Timeouts:${name}`]?.values ?? []),
    rttMin: rtt.length ? rtt[0] : null,
    rttP50: rtt.length ? percentile(rtt, 50) : null,
    rttP95: rtt.length ? percentile(rtt, 95) : null,
  };
}

/** RTT of one monitor over a range: CloudWatch averages per period, and what they spread between. */
export interface MonitorRtt {
  name: string;
  min: number;
  p50: number;
  p95: number;
  points: { t: string; v: number }[];
}

/** /api/analytics/latency/monitors: `hourly` when a point is the average of an hour, else of 5 minutes. */
export interface MonitorRttPayload {
  hourly: boolean;
  monitors: MonitorRtt[];
}

/** The monitors that have a measured RTT, the slowest first. */
export function rttByMonitor(metrics: Record<string, NfmSeries>): MonitorRtt[] {
  return Object.values(metrics)
    .filter((s) => s.metric === 'RoundTripTime' && s.values.length > 0)
    .map((s) => {
      const { rttMin, rttP50, rttP95 } = trafficSummary(metrics, s.monitor);
      return { name: s.monitor, min: rttMin!, p50: rttP50!, p95: rttP95!, points: toPoints(s) };
    })
    .sort((a, b) => b.p95 - a.p95);
}

/** /api/monitors/[name] payload; null when the monitor has no metrics at all. */
export function buildMonitorDetail(
  metrics: Record<string, NfmSeries>,
  name: string,
): MonitorDetail | null {
  const mine = Object.values(metrics).filter((s) => s.monitor === name);
  if (mine.length === 0) return null;
  const arn = mine.find((s) => s.monitorArn)?.monitorArn;
  const detail: MonitorDetail = {
    name,
    nhi: latestValue(metrics[`HealthIndicator:${name}`]),
    traffic: trafficSummary(metrics, name),
    nhiTimeline: { label: 'HealthIndicator', points: toPoints(metrics[`HealthIndicator:${name}`]) },
    dataSeries: { label: 'DataTransferred', points: toPoints(metrics[`DataTransferred:${name}`]) },
  };
  if (arn) detail.monitorArn = arn;
  return detail;
}
