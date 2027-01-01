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
/** The same address. Two VPCs can have the same one, but a report does not always say the VPC. */
const samePlace = (x: EndpointInfo, y: EndpointInfo) => Boolean(x.ip) && x.ip === y.ip && (!x.vpcId || !y.vpcId || x.vpcId === y.vpcId);
const samePlaces = (x: FlowEdge, y: FlowEdge) => samePlace(x.a, y.a) && samePlace(x.b, y.b);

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

/** What two reports of one flow between clusters have in common: the edgeHash depends on the names, which differ. */
const placesKey = ({ bucket, metric, category, targetPort, a, b }: FlowEdge) =>
  (a.ip && b.ip ? `${bucket}|${metric}|${category}|${targetPort}|${a.ip < b.ip ? `${a.ip}|${b.ip}` : `${b.ip}|${a.ip}`}` : undefined);

const noOtherName = (x: EndpointInfo, y: EndpointInfo) =>
  !isNamed(x) || !isNamed(y) || (x.podNamespace === y.podNamespace && x.podName === y.podName);

/** The ends of `f` in the order of `row`, when both can be the same flow: no end is named differently. */
function endsLike(row: FlowEdge, f: FlowEdge): [EndpointInfo, EndpointInfo] | undefined {
  if (row.monitor === f.monitor) return undefined;
  return ([[f.a, f.b], [f.b, f.a]] as [EndpointInfo, EndpointInfo][])
    .find(([a, b]) => samePlace(row.a, a) && samePlace(row.b, b) && noOtherName(row.a, a) && noOtherName(row.b, b));
}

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
 *
 * Of a flow between two clusters each monitor names its own end only, so the two
 * reports have different hashes. The addresses and the port say that they are one,
 * and the row gets the names of both.
 */
export function countOnce(flows: FlowEdge[], clusterOf?: ClusterOf): FlowEdge[] {
  const first = new Map<string, number>();
  const others = new Map<string, number[]>(); // further rows of a key: the same names in another cluster
  const places = new Map<string, number[]>(); // the rows of a pair of addresses, only with several clusters
  const once: FlowEdge[] = [];
  const remember = (key: string, i: number) => {
    const known = first.get(key);
    if (known === undefined) first.set(key, i);
    else if (known !== i) others.set(key, [...(others.get(key) ?? []), i]);
  };
  for (const f of flows) {
    const key = `${f.bucket}|${f.metric}|${f.category}|${f.edgeHash}`;
    let i = first.get(key);
    if (!clusterOf) {
      if (i === undefined) first.set(key, once.push(f) - 1);
      else if (f.value > once[i].value) once[i] = { ...once[i], value: f.value };
      continue;
    }
    const cluster = clusterOf(f.monitor);
    const known = i === undefined ? [] : [i, ...(others.get(key) ?? [])];
    const place = placesKey(f);
    if (i === undefined || isNamed(f.a) || isNamed(f.b)) {
      const near = known.find((k) => samePlaces(once[k], f));
      let ends: ReturnType<typeof endsLike>;
      const between = near === undefined && place ? places.get(place)?.find((k) => (ends = endsLike(once[k], f))) : undefined;
      if (between !== undefined && ends) {
        remember(key, between);
        // The monitor of all VPCs does not say whose names it has, so only its value counts.
        if (cluster) {
          const row = once[between];
          const [a, b] = ends.map((e) => inCluster(e, cluster));
          once[between] = { ...row, a: isNamed(row.a) ? row.a : a, b: isNamed(row.b) ? row.b : b };
        }
      }
      i = near ?? between ?? (cluster ? known.find((k) => clusterOf(once[k].monitor) === cluster) : i);
    }
    if (i !== undefined) {
      if (f.value > once[i].value) once[i] = { ...once[i], value: f.value };
      continue;
    }
    const at = once.push(named(f, cluster)) - 1;
    remember(key, at);
    if (place) places.set(place, [...(places.get(place) ?? []), at]);
  }
  return once;
}

/**
 * The same rows (each flow once) with the cluster on more names. The monitor of all VPCs does not say
 * the cluster of a pod, and its report is the only one where the query of the cluster failed or its
 * monitor did not exist yet. The same pod at the same address in another bucket of these windows says it;
 * otherwise one service would have two names and seem to vanish when the query works again.
 */
export function knownClusters(windows: FlowEdge[][]): FlowEdge[][] {
  const without = (e: EndpointInfo) => !e.cluster && isNamed(e);
  if (!windows.some((flows) => flows.some((f) => without(f.a) || without(f.b)))) return windows;
  const podKey = (e: EndpointInfo) => `${e.podNamespace}|${e.podName}|${e.serviceName}|${e.vpcId}|${e.ip}`;
  const clusters = new Map<string, EndpointInfo | null>(); // null: two clusters have such a pod
  const seen = new Set<EndpointInfo>();
  for (const flows of windows) {
    for (const f of flows) {
      for (const e of [f.a, f.b]) {
        if (!e.cluster || seen.has(e)) continue;
        seen.add(e);
        const key = podKey(e);
        const known = clusters.get(key);
        if (known === undefined) clusters.set(key, e);
        else if (known && known.cluster !== e.cluster) clusters.set(key, null);
      }
    }
  }
  const whole = (e: EndpointInfo) => (without(e) ? clusters.get(podKey(e)) ?? e : e);
  return windows.map((flows) => flows.map((f) => {
    const [a, b] = [whole(f.a), whole(f.b)];
    return a === f.a && b === f.b ? f : { ...f, a, b };
  }));
}
