// The rows of /clusters: each EKS cluster with the figures that its operations home shows. Pure
// functions, no I/O; the page imports the types.
import type { Series } from './analytics/aggregate';
import type { AttentionItem } from './analytics/attention';
import { STALE_SECONDS } from './collection-age';
import type { NfmSeries } from './cw-metrics';
import { metricsOf, type MonitorConfig } from './monitors';
import { buildOverviewKpis, trafficByMonitor } from './overview-metrics';

/**
 * ok: data of the last 15 minutes. late: only older data of the last hour. empty: configured, but no data
 * in the last hour. uncollected: it has nodes, but no monitor in the configuration.
 */
export type ClusterState = 'ok' | 'late' | 'empty' | 'uncollected';

export interface ClusterRow {
  name: string;
  state: ClusterState;
  /** What needs attention now, as on the operations home of this cluster, without the CloudWatch alarms. */
  critical: number;
  warn: number;
  dataTransferred: number | null;
  retransmissions: number | null;
  timeouts: number | null;
  rtt: number | null;
  /** null when the collector does not say it per cluster. */
  nodes: number | null;
  /** The newest 5-minute bucket of the last hour with a flow. */
  lastSeen: string | null;
}

/** Without data of the last hour nothing was compared, so "nothing to check" would be a claim. */
export const isUnchecked = ({ state }: ClusterRow): boolean => state === 'empty' || state === 'uncollected';

export interface ClustersPayload {
  buckets: number;
  clusters: ClusterRow[];
  /** DataTransferred per cluster, bytes per 5 minutes. */
  traffic: Series[];
  /** false when CloudWatch could not be read. */
  metricsAvailable: boolean;
}

export interface ClusterInput {
  config: MonitorConfig[];
  now: number;
  /** `metrics` has one value per hour. */
  hourly: boolean;
  metrics: Record<string, NfmSeries>;
  /** The last hour in 5-minute values, for the state of the monitors. */
  latest: Record<string, NfmSeries>;
  /** The flows of the last hour, once per monitor that reports them. */
  seen: { monitor: string; bucket: string }[];
  items: AttentionItem[];
  /** Running nodes per cluster; null from an older collector. */
  nodes: Record<string, number> | null;
}

/** /api/clusters/hours: what every cluster had in each hour; null for an hour without a value. */
export interface ClusterHours {
  /** The start of each hour, the oldest first. */
  hours: string[];
  clusters: { name: string; retransmissions: (number | null)[]; bytes: (number | null)[] }[];
}

const clustersOf = (config: MonitorConfig[]) => [...new Set(config.flatMap((m) => m.cluster ?? []))];

/** Clusters with problems first, then the ones with more traffic; those that nobody collects last. */
const byNeed = (x: ClusterRow, y: ClusterRow) =>
  Number(x.state === 'uncollected') - Number(y.state === 'uncollected') ||
  y.critical - x.critical || y.warn - x.warn ||
  (y.dataTransferred ?? -1) - (x.dataTransferred ?? -1) ||
  x.name.localeCompare(y.name);

export function clusterRows({ config, now, hourly, metrics, latest, seen, items, nodes }: ClusterInput): ClusterRow[] {
  const newest = new Map<string, string>();
  for (const { monitor, bucket } of seen) if (bucket > (newest.get(monitor) ?? '')) newest.set(monitor, bucket);

  const collected = clustersOf(config).map((name): ClusterRow => {
    const lastSeen = config.flatMap((m) => (m.cluster === name ? newest.get(m.name) ?? [] : [])).sort().at(-1) ?? null;
    const { kpis } = buildOverviewKpis(metricsOf(metrics, config, name), { hourly, now, monitors: config });
    const degraded = Object.values(metricsOf(latest, config, name))
      .filter((s) => s.metric === 'HealthIndicator' && (s.values.at(-1) ?? 0) > 0).length;
    const own = items.filter((i) => i.clusters?.includes(name));
    const critical = own.filter((i) => i.severity === 'critical').length;
    return {
      name,
      state: lastSeen === null ? 'empty' : now - Date.parse(lastSeen) <= STALE_SECONDS * 1000 ? 'ok' : 'late',
      critical: critical + degraded,
      warn: own.length - critical,
      dataTransferred: kpis.dataTransferred.value,
      retransmissions: kpis.retransmissions.value,
      timeouts: kpis.timeouts.value,
      rtt: kpis.rtt.value,
      nodes: nodes ? nodes[name] ?? 0 : null,
      lastSeen,
    };
  });
  const others = Object.entries(nodes ?? {})
    .filter(([name, n]) => n > 0 && !collected.some((c) => c.name === name))
    .map(([name, n]): ClusterRow => ({ name, state: 'uncollected', critical: 0, warn: 0, dataTransferred: null,
      retransmissions: null, timeouts: null, rtt: null, nodes: n, lastSeen: null }));
  return [...collected, ...others].sort(byNeed);
}

/** One line per cluster, by name, so that a cluster keeps its color. */
export function trafficByCluster(metrics: Record<string, NfmSeries>, config: MonitorConfig[]): Series[] {
  return clustersOf(config).sort().flatMap((name) => {
    const sums = new Map<string, number>();
    for (const { points } of trafficByMonitor(metricsOf(metrics, config, name))) {
      for (const { t, v } of points) sums.set(t, (sums.get(t) ?? 0) + v);
    }
    const points = [...sums].map(([t, v]) => ({ t, v })).sort((a, b) => a.t.localeCompare(b.t));
    return points.length ? [{ label: name, points }] : [];
  });
}

export const WEEK_HOURS = 7 * 24;
const HOUR_MS = 3_600_000;

/** The last seven days in whole hours, from hourly values. The hours come from the clock: one that no cluster has is a gap too. */
export function retransmissionHours(metrics: Record<string, NfmSeries>, config: MonitorConfig[], now: number): ClusterHours {
  const open = Math.floor(now / HOUR_MS) * HOUR_MS;
  const times = Array.from({ length: WEEK_HOURS }, (_, i) => open - (WEEK_HOURS - i) * HOUR_MS);
  const sums = (own: Record<string, NfmSeries>, metric: string) => {
    const byTime = new Map<number, number>();
    for (const s of Object.values(own)) {
      if (s.metric === metric) s.timestamps.forEach((t, i) => byTime.set(Date.parse(t), (byTime.get(Date.parse(t)) ?? 0) + s.values[i]));
    }
    return times.map((t) => byTime.get(t) ?? null);
  };
  return {
    hours: times.map((t) => new Date(t).toISOString()),
    clusters: clustersOf(config).sort().map((name) => {
      const own = metricsOf(metrics, config, name);
      return { name, retransmissions: sums(own, 'Retransmissions'), bytes: sums(own, 'DataTransferred') };
    }),
  };
}
