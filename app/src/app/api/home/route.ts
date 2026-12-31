import { cachedLens, getFlowsWindow, lensCacheKey, windowPlan } from '@/lib/ddb';
import { applyFlowFilters, parseLensParams } from '@/lib/analytics/filters';
import { homeLens, parseHomeView, trendAxis } from '@/lib/analytics/entity-ranking';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const { buckets, cluster, namespace, category } = parseLensParams(req);
    const view = parseHomeView(new URL(req.url).searchParams.get('view')) ?? 'network';
    const data = await cachedLens(lensCacheKey('home', req.url), async () => {
      const allFlows = await getFlowsWindow(buckets, { cluster });
      const now = Date.now();
      // Before filtering: the axis is what was collected, not what matches the filter.
      const axis = trendAxis(allFlows, buckets, now);
      return homeLens(applyFlowFilters(allFlows, { namespace, category }), {
        view, buckets, windowSeconds: windowPlan(buckets).windowSeconds, now, axis,
      });
    });
    return Response.json(data);
  } catch (e) {
    console.error('[api/home]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
