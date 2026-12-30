import { cachedLens, getFlowsWindow, lensCacheKey, windowPlan } from '@/lib/ddb';
import { applyFlowFilters, parseLensParams } from '@/lib/analytics/filters';
import { homeLens, parseHomeView } from '@/lib/analytics/entity-ranking';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const { buckets, namespace, category } = parseLensParams(req);
    const view = parseHomeView(new URL(req.url).searchParams.get('view')) ?? 'network';
    const data = await cachedLens(lensCacheKey('home', req.url), async () => {
      const flows = applyFlowFilters(await getFlowsWindow(buckets), { namespace, category });
      return homeLens(flows, {
        view, buckets, windowSeconds: windowPlan(buckets).windowSeconds, now: Date.now(),
      });
    });
    return Response.json(data);
  } catch (e) {
    console.error('[api/home]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
