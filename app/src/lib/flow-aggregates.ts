// Client-side aggregates for the flows page strip. Pure functions, no I/O —
// operate on the CURRENTLY loaded /api/flows result set only.
import type { DestCategory, EndpointInfo, FlowEdge } from './types';
import { CATEGORY_ORDER } from './chart-tokens';
import { withCluster } from './cluster-name';
import { countOnce } from './count-once';

export interface FlowAggregates {
  /** Bytes per local endpoint (a), sorted desc, capped at n. */
  topTalkers: { label: string; value: number }[];
  /** Bytes per destination category — every DestCategory key present (0-filled). */
  byCategory: Record<DestCategory, number>;
}

/** Stable display label: pod ns/name > serviceName > ip > instanceId > 'unknown', a name with its cluster where the row says it. */
function endpointLabel(e: EndpointInfo): string {
  if (e.podName) return withCluster(e.podNamespace ? `${e.podNamespace}/${e.podName}` : e.podName, e.cluster);
  // The collector stores a missing name as an empty text.
  if (e.serviceName) return withCluster(e.serviceName, e.cluster);
  return e.ip || e.instanceId || 'unknown';
}

/**
 * Aggregate DATA_TRANSFERRED bytes over a flow result set: per local endpoint
 * (top talkers, desc) and per destination category. Rows with any other
 * metric (RTT, retransmissions, timeouts) are ignored — only DATA_TRANSFERRED
 * carries byte counts. The rows are listed per monitor, but a flow that two
 * monitors report counts once.
 */
export function flowAggregates(flows: FlowEdge[], n = 8): FlowAggregates {
  const byTalker = new Map<string, number>();
  const byCategory = Object.fromEntries(
    CATEGORY_ORDER.map((c) => [c, 0]),
  ) as Record<DestCategory, number>;

  // /api/flows says the cluster of the names when there are several (nameClusters).
  const clusters = new Map(flows.map((f) => [f.monitor, f.a.cluster ?? f.b.cluster] as const).filter(([, cluster]) => cluster));
  for (const f of countOnce(flows, clusters.size ? (monitor) => clusters.get(monitor) : undefined)) {
    if (f.metric !== 'DATA_TRANSFERRED') continue;
    const label = endpointLabel(f.a);
    byTalker.set(label, (byTalker.get(label) ?? 0) + f.value);
    byCategory[f.category] = (byCategory[f.category] ?? 0) + f.value;
  }

  const topTalkers = [...byTalker.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((x, y) => y.value - x.value || x.label.localeCompare(y.label))
    .slice(0, n);

  return { topTalkers, byCategory };
}
