// Which names of a window pair cannot be compared, although the pair as a whole can (`comparable`).
// Each cluster has its own monitor. One that has just started, or that stopped for a while, would
// make all of its services look as if they had surged or vanished. Pure functions, no I/O.
import { isClusterMonitor } from '../count-once';
import { clusterNamer } from '../monitors';
import type { EndpointInfo, FlowEdge } from '../types';
import { entitiesOf, entityKey } from './aggregate';
import { enoughParts } from './filters';

export interface FlowPair { current: FlowEdge[]; prior: FlowEdge[] }

/**
 * The cluster monitors that lack parts of one of the two windows; none while one cluster is collected,
 * which is judged with the whole pair. A monitor of VPCs is not looked at: of its rows only those are left
 * that no cluster monitor has (count-once.ts), and these may be few without anything missing.
 */
export function lackingMonitors({ current, prior }: FlowPair, buckets: number): string[] {
  if (!clusterNamer(process.env.MONITORS)) return [];
  const seen = new Map<string, [Set<string>, Set<string>]>();
  [current, prior].forEach((flows, window) => {
    for (const { monitor, bucket } of flows) {
      let parts = seen.get(monitor);
      if (!parts) seen.set(monitor, (parts = [new Set(), new Set()]));
      parts[window].add(bucket);
    }
  });
  return [...seen].filter(([monitor, [now, before]]) => isClusterMonitor(monitor) && !enoughParts(now.size, before.size, buckets))
    .map(([monitor]) => monitor);
}

/**
 * True for a name (entityKey of a service, or the ID of an instance) whose two values must not be compared:
 * - a pod or service of a cluster whose monitor lacks data, and an address in the flows of such a monitor;
 * - a Kubernetes name without a cluster, when some cluster lacks data or the same name also has one. Only
 *   the monitor of all VPCs gives such names, for as long as the monitor of the cluster has no report.
 */
export function notComparable(pair: FlowPair, buckets: number): (label: string) => boolean {
  const clusterOf = clusterNamer(process.env.MONITORS);
  if (!clusterOf) return () => false;
  const lacking = new Set(lackingMonitors(pair, buckets));
  const clusters = new Set([...lacking].map(clusterOf));
  const labels = new Set<string>();
  const bare = new Set<string>();
  const withCluster = new Set<string>();
  const { keyOf } = entitiesOf(pair.current, pair.prior);
  const ends = new Set<EndpointInfo>(); // shared between the rows, so there are far fewer of them
  for (const f of [...pair.current, ...pair.prior]) {
    for (const e of [f.a, f.b]) {
      const isAddress = !e.serviceName && !e.podName;
      if (isAddress ? !lacking.has(f.monitor) : ends.has(e)) continue;
      ends.add(e);
      const label = entityKey(e, 'service');
      if (isAddress) labels.add(label).add(keyOf(e));
      else if (!e.cluster) bare.add(label);
      else {
        withCluster.add(entityKey({ ...e, cluster: undefined }, 'service'));
        if (clusters.has(e.cluster)) labels.add(label);
      }
    }
  }
  return (label) => labels.has(label) || (bare.has(label) && (lacking.size > 0 || withCluster.has(label)));
}
