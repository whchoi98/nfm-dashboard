import { cachedLens, getFlowsWindow, lensCacheKey, windowPlan } from '@/lib/ddb';
import { applyFlowFilters, parseLensParams } from '@/lib/analytics/filters';
import { parseMonitorsEnv } from '@/lib/monitors';
import { buildTopologyMap } from '@/lib/topology-map/build';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const { buckets, cluster, namespace, category } = parseLensParams(req);
    const data = await cachedLens(lensCacheKey('topology-map', req.url), async () => {
      const { windowSeconds } = windowPlan(buckets);
      const flows = await getFlowsWindow(buckets, { paths: false, cluster });
      const clusters = parseMonitorsEnv(process.env.MONITORS);
      // The namespace goes to the map: it learns names from all flows and keeps the direct peers.
      return buildTopologyMap(applyFlowFilters(flows, { category }), {
        windowSeconds,
        namespace,
        clusterOf: (monitor) => clusters[monitor] ?? null,
      });
    });
    return Response.json(data);
  } catch (e) {
    console.error('[api/topology/map]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
