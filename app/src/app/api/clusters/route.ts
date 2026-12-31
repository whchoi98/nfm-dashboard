// /api/clusters — every EKS cluster with its state, what needs attention and the KPIs of ?buckets=, with
// the same functions as the operations home of one cluster. Not cached as a whole: the KPIs come from
// CloudWatch; the flows and the attention list are cached where they are read.
import { GRAIN_SWITCH_BUCKETS, parseLensParams } from '@/lib/analytics/filters';
import { attentionNow } from '@/lib/attention-now';
import { clusterRows, trafficByCluster, type ClustersPayload } from '@/lib/clusters';
import { getNfmMetrics, hourlyToFiveMinuteMean } from '@/lib/cw-metrics';
import { getCoverage, getFlowsWindow } from '@/lib/ddb';
import { parseMonitorConfig } from '@/lib/monitors';
import { closedHours } from '@/lib/overview-metrics';

export const dynamic = 'force-dynamic';

const HOUR_BUCKETS = 12;

/** ?retrans=, ?timeout= and ?sigma= as in /api/attention. */
export async function GET(req: Request) {
  try {
    const { buckets } = parseLensParams(req);
    const config = parseMonitorConfig(process.env.MONITORS);
    const hourly = buckets > GRAIN_SWITCH_BUCKETS;
    const now = Date.now();
    const read = (minutes: number, periodSeconds: 300 | 3600) =>
      getNfmMetrics(minutes, { periodSeconds, now }).catch((e) => {
        console.error('[api/clusters]', e);
        return null;
      });
    const ranged = read(buckets * 5, hourly ? 3600 : 300);
    const [range, latest, seen, { items }, coverage] = await Promise.all([
      ranged,
      // The state of a monitor is its latest one; an hourly maximum would keep a past breach in it.
      hourly ? read(60, 300) : ranged,
      getFlowsWindow(HOUR_BUCKETS, { everyMonitor: true }),
      attentionNow(req),
      getCoverage(),
    ]);
    const metrics = hourly ? hourlyToFiveMinuteMean(range ?? {}) : range ?? {};
    const payload: ClustersPayload = {
      buckets,
      clusters: clusterRows({ config, now, hourly, metrics, latest: latest ?? {}, seen, items, nodes: coverage?.eksClusters ?? null }),
      traffic: trafficByCluster(hourly ? closedHours(metrics, now) : metrics, config),
      metricsAvailable: range !== null && latest !== null,
    };
    return Response.json(payload);
  } catch (e) {
    console.error('[api/clusters]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
