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
 * The name shown for a label of entityKey(e, 'service') in lists with one row per address: an instance
 * by its ID and that address. Every other label stays. Lists that judge use entitiesOf.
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

/** What counts as one target when services, servers and addresses are judged. */
export interface Entities {
  /** entityKey(e, 'service'), except that all addresses of an instance are one target: its ID. */
  keyOf: (e: EndpointInfo) => string;
  /** The name shown for a key: of an instance with one address in these flows also the address. */
  nameOf: (key: string) => string;
}

/**
 * The targets of these windows (ADR-025). Rates, changes and traffic of a target must all be sums over
 * the same flows: a few MB on one address of a busy instance otherwise read as a critical instance.
 */
export function entitiesOf(...windows: FlowEdge[][]): Entities {
  const instanceOf = new Map<string, string>();
  const addresses = new Map<string, string[]>();
  for (const flows of windows) {
    for (const f of flows) {
      for (const e of [f.a, f.b]) {
        if (!e.instanceId || !e.ip || e.serviceName || e.podName) continue;
        const label = entityKey(e, 'service');
        // The first one wins, as in refsByLabel: an address can move to another instance.
        if (instanceOf.has(label)) continue;
        instanceOf.set(label, e.instanceId);
        addresses.set(e.instanceId, [...(addresses.get(e.instanceId) ?? []), label]);
      }
    }
  }
  return {
    keyOf: (e) => {
      const label = entityKey(e, 'service');
      return instanceOf.get(label) ?? label;
    },
    nameOf: (key) => {
      const own = addresses.get(key) ?? [];
      return own.length === 1 ? `${key} (${own[0]})` : key;
    },
  };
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
