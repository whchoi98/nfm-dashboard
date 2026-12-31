import { nameClusters } from '@/lib/count-once';
import { queryFlowsByBucket, queryPodFlows, recentBuckets } from '@/lib/ddb';
import { clusterNamer, parseMonitorConfig } from '@/lib/monitors';

export const dynamic = 'force-dynamic';

const MAX_ROWS = 1000;

/**
 * GET /api/flows?bucket=&monitor=&ns=&pod=&limit=&cluster= → { flows }: the reports of one 5-minute bucket or of one
 * pod. With ?cluster= those of the monitors of one EKS cluster; without it the names carry
 * their cluster as soon as there are several.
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
    const rows = one ? flows.filter((f) => own.has(f.monitor)) : nameClusters(flows, clusterNamer(process.env.MONITORS));
    return Response.json({ flows: rows.slice(0, limit) });
  } catch (e) {
    console.error('[api/flows]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
