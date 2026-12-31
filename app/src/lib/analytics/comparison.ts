// Which names of a window pair cannot be compared, although the pair as a whole can (`comparable`).
// Each cluster has its own monitor. One that has just started, or that stopped for a while, would
// make all of its services look as if they had surged or vanished. Pure functions, no I/O.
import { isClusterMonitor } from '../count-once';
import type { FlowEdge } from '../types';
import { entityKey } from './aggregate';
import { enoughParts } from './filters';

export interface FlowPair { current: FlowEdge[]; prior: FlowEdge[] }

/**
 * The cluster monitors that lack parts of one of the two windows; none while there is only one, which
 * is judged with the whole pair. A monitor of VPCs is not looked at: of its rows only those are left
 * that no cluster monitor has (count-once.ts), and these may be few without anything missing.
 */
export function lackingMonitors({ current, prior }: FlowPair, buckets: number): string[] {
  const seen = new Map<string, [Set<string>, Set<string>]>();
  [current, prior].forEach((flows, window) => {
    for (const { monitor, bucket } of flows) {
      let parts = seen.get(monitor);
      if (!parts) seen.set(monitor, (parts = [new Set(), new Set()]));
      parts[window].add(bucket);
    }
  });
  const clusters = [...seen].filter(([monitor]) => isClusterMonitor(monitor));
  if (clusters.length < 2) return [];
  return clusters.filter(([, [now, before]]) => !enoughParts(now.size, before.size, buckets)).map(([monitor]) => monitor);
}

/**
 * True for a name (entityKey of a service) whose two values must not be compared: that of any flow of
 * such a monitor, and every Kubernetes name without a cluster. The monitor of all VPCs reports those as
 * long as the cluster has no monitor of its own, so they come and go with it.
 */
export function notComparable(pair: FlowPair, buckets: number): (label: string) => boolean {
  const lacking = new Set(lackingMonitors(pair, buckets));
  if (!lacking.size) return () => false;
  const labels = new Set<string>();
  for (const f of [...pair.current, ...pair.prior]) {
    for (const e of [f.a, f.b]) {
      const unknownCluster = !e.cluster && (e.serviceName || e.podName);
      if (lacking.has(f.monitor) || unknownCluster) labels.add(entityKey(e, 'service'));
    }
  }
  return (label) => labels.has(label);
}
