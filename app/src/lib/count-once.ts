// The NFM monitors overlap: the one of all VPCs also sees the traffic of the
// cluster monitors, and both report a flow with the same value. Whatever adds
// up flows of several monitors has to count each of them once.
import type { EndpointInfo, FlowEdge } from './types';

const CLUSTER_PREFIX = 'nfm-eks-';

/** The monitor of one EKS cluster (nfm-eks-<cluster>, see onboarding/onboard_nfm.py). */
export const isClusterMonitor = (name: string) =>
  name.startsWith(CLUSTER_PREFIX) && name.length > CLUSTER_PREFIX.length;

/** The monitor of all VPCs, which contains the cluster monitors. */
export const isVpcMonitor = (name: string) => name.startsWith('nfm-vpc');

/** Cluster monitors first: countOnce keeps the first report of a flow, so the flow keeps its cluster. */
export const clusterMonitorsFirst = (names: string[]): string[] =>
  [...names.filter(isClusterMonitor), ...names.filter((n) => !isClusterMonitor(n))];

type ClusterOf = (monitor: string) => string | undefined;

const isNamed = (e: EndpointInfo) => Boolean(e.podName || e.serviceName);
const sameAddresses = (x: FlowEdge, y: FlowEdge) => Boolean(x.a.ip && x.b.ip) && x.a.ip === y.a.ip && x.b.ip === y.b.ip;

// Ends are shared between the rows in memory (flow-parts.ts), so their named copies are as well.
const copies = new WeakMap<EndpointInfo, EndpointInfo>();
function inCluster(e: EndpointInfo, cluster: string): EndpointInfo {
  if (!isNamed(e)) return e;
  let copy = copies.get(e);
  if (copy?.cluster !== cluster) copies.set(e, (copy = { ...e, cluster }));
  return copy;
}

const named = (f: FlowEdge, cluster?: string): FlowEdge =>
  (cluster ? { ...f, a: inCluster(f.a, cluster), b: inCluster(f.b, cluster) } : f);

/** Every report, its named ends with the cluster of the monitor: for a list of several clusters. */
export const nameClusters = (flows: FlowEdge[], clusterOf: ClusterOf): FlowEdge[] => flows.map((f) => named(f, clusterOf(f.monitor)));

/**
 * One row per bucket, metric, category and edge: the first report, with the
 * largest value that any report has.
 *
 * `clusterOf` is given where several clusters are shown together (clusterNamer in
 * monitors.ts). The names in a report are those of the monitor's own cluster, so
 * its named ends get the cluster. An edgeHash names the pods and not their
 * cluster: reports of two clusters are one flow only when the addresses agree, or
 * when no end has a name. A report without a cluster belongs to the row with its
 * addresses, else to the first one.
 */
export function countOnce(flows: FlowEdge[], clusterOf?: ClusterOf): FlowEdge[] {
  const first = new Map<string, number>();
  const others = new Map<string, number[]>(); // further rows of a key: the same names in another cluster
  const once: FlowEdge[] = [];
  for (const f of flows) {
    const key = `${f.bucket}|${f.metric}|${f.category}|${f.edgeHash}`;
    const cluster = clusterOf?.(f.monitor);
    let i = first.get(key);
    const known = i === undefined ? [] : [i, ...(others.get(key) ?? [])];
    if (known.length && clusterOf && (isNamed(f.a) || isNamed(f.b))) {
      i = known.find((k) => sameAddresses(once[k], f))
        ?? (cluster ? known.find((k) => clusterOf(once[k].monitor) === cluster) : i);
    }
    if (i !== undefined) {
      if (f.value > once[i].value) once[i] = { ...once[i], value: f.value };
      continue;
    }
    const at = once.push(named(f, cluster)) - 1;
    if (known.length) others.set(key, [...known.slice(1), at]);
    else first.set(key, at);
  }
  return once;
}
