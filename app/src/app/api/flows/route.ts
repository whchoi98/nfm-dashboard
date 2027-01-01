import { nameClusters } from '@/lib/count-once';
import { queryFlowsByBucket, queryPodFlows, recentBuckets } from '@/lib/ddb';
import { clusterNamer, parseMonitorConfig } from '@/lib/monitors';
import type { FlowEdge } from '@/lib/types';

export const dynamic = 'force-dynamic';

const MAX_ROWS = 1000;

/**
 * The rows that fit into `limit`. They come monitor by monitor, so a plain cut would leave out the last
 * clusters: the flows are taken in turn from every monitor, each with all its metrics, or a rate of it
 * would be wrong.
 */
function inTurn(rows: FlowEdge[], limit: number): FlowEdge[] {
  const byMonitor = new Map<string, Map<string, FlowEdge[]>>();
  for (const f of rows) {
    const flows = byMonitor.get(f.monitor) ?? new Map<string, FlowEdge[]>();
    byMonitor.set(f.monitor, flows);
    const of = flows.get(f.edgeHash);
    if (of) of.push(f);
    else flows.set(f.edgeHash, [f]);
  }
  const queues = [...byMonitor.values()].map((flows) => [...flows.values()]);
  const taken = new Set<FlowEdge>();
  for (let turn = 0; queues.some((q) => turn < q.length); turn++) {
    for (const q of queues) {
      const flow = q[turn] ?? [];
      if (taken.size + flow.length > limit) return rows.filter((f) => taken.has(f));
      for (const f of flow) taken.add(f);
    }
  }
  return rows;
}

/**
 * GET /api/flows?bucket=&monitor=&ns=&pod=&limit=&cluster= → { flows }: the reports of one 5-minute bucket or of one
 * pod. With ?cluster= those of the monitors of one EKS cluster; without it the names carry
 * their cluster as soon as there are several. `total` is the number of rows when the limit cuts those of a bucket.
 */
export async function GET(req: Request) {
  try {
    const sp = new URL(req.url).searchParams;
    const pod = sp.get('pod'), ns = sp.get('ns');
    if (!!pod !== !!ns) {
      return Response.json({ error: 'ns and pod must be provided together' }, { status: 400 });
    }
    const limit = Math.min(Math.max(Number(sp.get('limit')) || 200, 1), MAX_ROWS);
    const cluster = sp.get('cluster');
    const one = cluster && cluster !== 'all';
    const flows = pod && ns
      // Another cluster can have a pod of the same name, whose rows would use up the limit.
      ? await queryPodFlows(ns, pod, one ? MAX_ROWS : limit)
      : await queryFlowsByBucket(sp.get('bucket') ?? recentBuckets(1)[0],
          sp.get('monitor') ?? undefined);
    const own = new Set(parseMonitorConfig(process.env.MONITORS).filter((m) => m.cluster === cluster).map((m) => m.name));
    const clusterOf = clusterNamer(process.env.MONITORS);
    const rows = one ? flows.filter((f) => own.has(f.monitor)) : clusterOf ? nameClusters(flows, clusterOf) : flows;
    if (clusterOf && !pod && rows.length > limit) return Response.json({ flows: inTurn(rows, limit), total: rows.length });
    return Response.json({ flows: rows.slice(0, limit) });
  } catch (e) {
    console.error('[api/flows]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
