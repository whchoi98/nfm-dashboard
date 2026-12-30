// The NFM monitors overlap: the one of all VPCs also sees the traffic of the
// cluster monitors, and both report a flow with the same value. Whatever adds
// up flows of several monitors has to count each of them once.
import type { FlowEdge } from './types';

const CLUSTER_PREFIX = 'nfm-eks-';

/** The monitor of one EKS cluster (nfm-eks-<cluster>, see onboarding/onboard_nfm.py). */
export const isClusterMonitor = (name: string) =>
  name.startsWith(CLUSTER_PREFIX) && name.length > CLUSTER_PREFIX.length;

/** The monitor of all VPCs, which contains the cluster monitors. */
export const isVpcMonitor = (name: string) => name.startsWith('nfm-vpc');

/** Cluster monitors first: countOnce keeps the first report of a flow, so the flow keeps its cluster. */
export const clusterMonitorsFirst = (names: string[]): string[] =>
  [...names.filter(isClusterMonitor), ...names.filter((n) => !isClusterMonitor(n))];

/**
 * One row per bucket, metric, category and edge: the first report, with the
 * largest value that any report has. An edgeHash names the pods, not their
 * cluster, so two monitored clusters with pods of the same names (a
 * StatefulSet) share a row.
 */
export function countOnce(flows: FlowEdge[]): FlowEdge[] {
  const at = new Map<string, number>();
  const once: FlowEdge[] = [];
  for (const f of flows) {
    const key = `${f.bucket}|${f.metric}|${f.category}|${f.edgeHash}`;
    const i = at.get(key);
    if (i === undefined) at.set(key, once.push(f) - 1);
    else if (f.value > once[i].value) once[i] = { ...once[i], value: f.value };
  }
  return once;
}
