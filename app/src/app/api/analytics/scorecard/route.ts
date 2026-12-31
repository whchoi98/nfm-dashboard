import { getFlowsWindow } from '@/lib/ddb';
import { applyFlowFilters, parseLensParams } from '@/lib/analytics/filters';
import { scorecardLens } from '@/lib/analytics/scorecard';
import { getNfmMetrics, healthByMonitor } from '@/lib/cw-metrics';
import { metricsOf, parseMonitorConfig } from '@/lib/monitors';
import type { Series } from '@/lib/analytics/aggregate';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const { buckets, cluster, namespace, category } = parseLensParams(req);
    const filters = { namespace, category };
    // Asked for together, the two reads share one load even when a new cycle arrives.
    const [flows, reports] = (await Promise.all([
      getFlowsWindow(buckets, { paths: false, cluster }),
      getFlowsWindow(buckets, { paths: false, cluster, everyMonitor: true }),
    ])).map((rows) => applyFlowFilters(rows, filters));
    let byMonitor: Record<string, Series> = {};
    try {
      byMonitor = healthByMonitor(metricsOf(await getNfmMetrics(), parseMonitorConfig(process.env.MONITORS), cluster));
    } catch (e) {
      // CW being down must not 500 the whole lens — fall back to flows-only
      // (null availability, empty breach timeline).
      console.error('[api/analytics/scorecard] CloudWatch fetch failed; availability omitted', e);
    }
    return Response.json(scorecardLens(flows, { byMonitor }, reports));
  } catch (e) {
    console.error('[api/analytics/scorecard]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
