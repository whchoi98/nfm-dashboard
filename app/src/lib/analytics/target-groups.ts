// One row per target and its cluster, for the lists of /anomalies and /alerts. Pure, client-safe.
import type { EndpointInfo, FlowEdge } from '../types';
import type { Anomaly, AnomalySeverity } from './anomalies';

/** The clusters that report each key: of its name, else of the monitor that saw the flow. */
export function clustersByKey(
  flows: FlowEdge[],
  keyOf: (e: EndpointInfo) => string | undefined,
  clusterOf: (monitor: string) => string | undefined,
): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const f of flows) {
    const sawIt = clusterOf(f.monitor);
    for (const e of [f.a, f.b]) {
      const cluster = e.cluster ?? sawIt;
      const key = cluster && keyOf(e);
      if (!key) continue;
      const known = found.get(key) ?? [];
      if (!known.includes(cluster)) found.set(key, [...known, cluster].sort());
    }
  }
  return found;
}

export interface TargetGroup<T> {
  key: string;
  /** Null for the targets that several clusters report, and for those of no known cluster. */
  cluster: string | null;
  items: T[];
}

/** In the order of the list, which starts with the most urgent target. */
export function groupByCluster<T extends { clusters?: string[] }>(items: T[]): TargetGroup<T>[] {
  const groups = new Map<string, TargetGroup<T>>();
  for (const item of items) {
    const [cluster = null, second] = item.clusters ?? [];
    const key = cluster === null ? 'unknown' : second ? 'several' : `cluster:${cluster}`;
    const group = groups.get(key) ?? { key, cluster: second ? null : cluster, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export interface AnomalyTarget {
  key: string;
  label: string;
  /** The worst of its signals. */
  severity: AnomalySeverity;
  clusters?: string[];
  anomalies: Anomaly[];
}

/** The anomalies by what they are about, in the order of the list. */
export function anomalyTargets(anomalies: Anomaly[]): AnomalyTarget[] {
  const targets = new Map<string, AnomalyTarget>();
  for (const a of anomalies) {
    const target = targets.get(a.key)
      ?? { key: a.key, label: a.label, severity: a.severity, ...(a.clusters ? { clusters: a.clusters } : {}), anomalies: [] };
    target.anomalies.push(a);
    if (a.severity === 'critical') target.severity = 'critical';
    targets.set(a.key, target);
  }
  return [...targets.values()];
}
