// Shared aggregation helpers for the analytics lenses (cost/reliability/latency/dependencies).
// Pure functions, no I/O. Consumed by app/src/lib/analytics/{cost,reliability,latency,dependencies}.ts.
import { withCluster } from '../cluster-name';
import type { EndpointInfo, FlowEdge, MetricName } from '../types';

export type EntityKind = 'pod' | 'service' | 'namespace' | 'az' | 'azpair' | 'vpc';
export interface Series { label: string; points: { t: string; v: number }[]; }

const UNKNOWN = 'unknown';

/** One edge: its hash says the names of the pods, and two clusters can have pods of the same names. */
export const edgeKey = (f: FlowEdge): string => withCluster(f.edgeHash, f.a.cluster ?? f.b.cluster);

/**
 * Stable label for an endpoint at the given entity granularity. Missing fields -> 'unknown'.
 * The collector stores a missing name as an empty text, so `??` would end at it. A name without
 * a namespace stands alone: only a Kubernetes name has a slash. Where several clusters are shown
 * together, a pod or service also has its cluster (cluster-name.ts); a namespace has none, as its filter.
 */
export function entityKey(e: EndpointInfo, kind: EntityKind): string {
  const scoped = (name: string) => (e.podNamespace ? `${e.podNamespace}/${name}` : name);
  switch (kind) {
    case 'pod':
      return e.podName ? withCluster(scoped(e.podName), e.cluster) : UNKNOWN;
    case 'service': {
      // The IP comes before the instance ID: every flow has it, but not every flow of an instance has the ID.
      const name = e.serviceName || e.podName;
      if (name) return withCluster(scoped(name), e.cluster);
      const address = e.ip || e.instanceId;
      return address ? scoped(address) : UNKNOWN;
    }
    case 'namespace':
      return e.podNamespace || UNKNOWN;
    case 'az':
      return e.az || UNKNOWN;
    case 'vpc':
      return e.vpcId || UNKNOWN;
    case 'azpair':
      // azpair is an edge-level concept (needs both endpoints); not derivable from one endpoint.
      return UNKNOWN;
  }
}

/**
 * The name shown for a label of entityKey(e, 'service'): an instance by its ID and its address,
 * because the operations home and the incidents know it by its ID. Every other label stays.
 */
export function instanceNames(...windows: FlowEdge[][]): (label: string) => string {
  const ids = new Map<string, string>();
  for (const flows of windows) {
    for (const f of flows) {
      for (const e of [f.a, f.b]) if (e.instanceId && e.ip && !e.serviceName && !e.podName) ids.set(entityKey(e, 'service'), e.instanceId);
    }
  }
  return (label) => (ids.has(label) ? `${ids.get(label)} (${label})` : label);
}

/** Nearest-rank percentile over an ascending-sorted array; index clamped to [0, len-1]; empty -> 0. */
export function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sortedAsc.length);
  const idx = Math.min(Math.max(rank - 1, 0), sortedAsc.length - 1);
  return sortedAsc[idx];
}

/** Events per GB with 0-division guard (shared by reliability/network-analytics lenses). */
export function ratePerGb(events: number, bytes: number): number {
  return bytes === 0 ? 0 : events / Math.max(bytes / 1e9, 1e-9);
}

/** Health thresholds for retransmission/timeout RATE (events per GB) — shared by monitor chips + edge-health matrix. */
export const RETRANS_RATE_WARN = 5;
export const RETRANS_RATE_DANGER = 10;
export const TIMEOUT_RATE_WARN = 5;
export const TIMEOUT_RATE_DANGER = 10;

/** Fewer events than this are never a warning or critical: over a few MB one event already breaks a rate. */
export const MIN_EVENTS = 5;

/** The traffic a rate needs to be called critical, or to be a problem on the operations home and the map. */
export const MIN_JUDGED_BYTES = 10e6;

/** Events per GB for a comparison with a threshold: 0 for fewer than MIN_EVENTS. Tables show ratePerGb. */
export const judgedRate = (events: number, bytes: number) => (events < MIN_EVENTS ? 0 : ratePerGb(events, bytes));

/** Bytes by which an entity is judged, where the traffic of its key alone is not all of it. */
export type VolumeOf = (key: string) => number;

/**
 * Severity of a value that broke its bar: critical beyond twice the bar, and only for an entity
 * that moved MIN_JUDGED_BYTES. A comparison of two windows passes the larger of both volumes, so
 * that traffic that collapsed does not hide how bad it is.
 */
export const severityOver = (value: number, bar: number, bytes: number): 'critical' | 'warn' =>
  (value > 2 * bar && bytes >= MIN_JUDGED_BYTES ? 'critical' : 'warn');

/** Sum of `value` over flows whose metric matches. */
export function sumByMetric(flows: FlowEdge[], metric: MetricName): number {
  let sum = 0;
  for (const f of flows) if (f.metric === metric) sum += f.value;
  return sum;
}

/** Group items into a Map by the string key produced by keyFn (insertion order preserved). */
export function groupBy<T>(items: T[], keyFn: (t: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyFn(item);
    const bucket = groups.get(key);
    if (bucket) bucket.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}
