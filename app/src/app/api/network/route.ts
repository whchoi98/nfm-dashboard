import { cachedLens, getFlowsWindow, lensCacheKey, windowEnd, windowPlan } from '@/lib/ddb';
import { applyFlowFilters, parseLensParams } from '@/lib/analytics/filters';
import {
  networkAnalyticsLens, NET_METRICS, SCOPES, type NetMetric, type Scope,
} from '@/lib/analytics/network-analytics';

export const dynamic = 'force-dynamic';

/** Invalid/missing scope or metric params fall back to defaults (never 400). */
function parseScope(raw: string | null): Scope {
  return SCOPES.includes(raw as Scope) ? (raw as Scope) : 'service';
}
function parseMetric(raw: string | null): NetMetric {
  return NET_METRICS.includes(raw as NetMetric) ? (raw as NetMetric) : 'volume';
}

export async function GET(req: Request) {
  try {
    const { buckets, cluster, namespace, category } = parseLensParams(req);
    const url = new URL(req.url);
    const sourceScope = parseScope(url.searchParams.get('src'));
    const destScope = parseScope(url.searchParams.get('dst'));
    const metric = parseMetric(url.searchParams.get('metric'));
    const data = await cachedLens(lensCacheKey('network', req.url), async () => {
      const plan = windowPlan(buckets, await windowEnd());
      // Both monitors of a flow list it in their own row; asked for together, the two reads share one load.
      const byMonitor = sourceScope === 'monitor' || destScope === 'monitor';
      const [flows, reports] = (await Promise.all([
        getFlowsWindow(buckets, { paths: false, cluster }),
        ...(byMonitor ? [getFlowsWindow(buckets, { paths: false, cluster, everyMonitor: true })] : []),
      ])).map((rows) => applyFlowFilters(rows, { namespace, category }));
      return networkAnalyticsLens(flows, {
        sourceScope,
        destScope,
        metric,
        windowSeconds: plan.windowSeconds,
        buckets: plan.buckets,
        reports,
      });
    });
    return Response.json(data);
  } catch (e) {
    console.error('[api/network]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
