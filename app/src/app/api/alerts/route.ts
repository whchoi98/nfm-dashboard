import { readAlarms } from '@/lib/cw-alarms';
import { getNfmMetrics } from '@/lib/cw-metrics';
import { getCollectionHistory, getFlowsWindow, getFlowsWindowPair } from '@/lib/ddb';
import { reliabilityLens } from '@/lib/analytics/reliability';
import { notComparable } from '@/lib/analytics/comparison';
import { moversLens } from '@/lib/analytics/movers';
import { comparable, parseLensParams } from '@/lib/analytics/filters';
import { compositeConditions } from '@/lib/analytics/composite-conditions';
import { deriveEvents } from '@/lib/alerts';
import { metricsOf, parseMonitorConfig, parseMonitorsEnv } from '@/lib/monitors';

export const dynamic = 'force-dynamic';

/** Half an hour against the half hour before. */
const PAIR_BUCKETS = 6;

/**
 * GET /api/alerts → { alarms, events, composite, compared, unavailable }: live CloudWatch alarm
 * states plus the derived event feed (NHI degradation, reliability breaches,
 * collection gaps, retrans/timeout spikes) plus the composite-condition view
 * (G5 — entities breaching >=2 signals simultaneously, a dashboard signal,
 * NOT a CloudWatch alarm). When the two windows are not complete enough to
 * compare, `compared` is false, `composite` is empty and the feed has no spike
 * events. CloudWatch failures degrade to partial sections and
 * are named in `unavailable` ('alarms', 'metrics'), so that an empty list is not
 * read as "all clear" — only the DDB-backed signals failing produces a 500.
 * With ?cluster= the feed and the composite conditions are those of one EKS cluster;
 * the alarms and the collection cycles belong to the whole dashboard.
 */
export async function GET(req: Request) {
  try {
    const { cluster } = parseLensParams(req);
    let metricsOk = true;
    const [{ alarms, ok: alarmsOk }, cwSeries, flows, pair, history] = await Promise.all([
      readAlarms(),
      getNfmMetrics().catch((e) => {
        console.error('[api/alerts] CloudWatch metrics failed; nhi events omitted', e);
        metricsOk = false;
        return {} as Awaited<ReturnType<typeof getNfmMetrics>>;
      }),
      getFlowsWindow(undefined, { cluster }),
      getFlowsWindowPair(PAIR_BUCKETS, { cluster }),
      getCollectionHistory(),
    ]);

    // Degraded ⇔ the monitor's latest HealthIndicator sample > 0 (cw-metrics contract).
    const clusters = parseMonitorsEnv(process.env.MONITORS);
    const watched = cluster && cluster !== 'all' ? metricsOf(cwSeries, parseMonitorConfig(process.env.MONITORS), cluster) : cwSeries;
    const nhiByMonitor = Object.values(watched)
      .filter((s) => s.metric === 'HealthIndicator')
      .map((s) => ({ monitor: s.monitor, degraded: (s.values[s.values.length - 1] ?? 0) > 0, cluster: clusters[s.monitor] }));

    // A partial window reports spikes that did not happen.
    const compared = comparable(pair, PAIR_BUCKETS);
    const skip = notComparable(pair, PAIR_BUCKETS);
    const movers = compared ? moversLens(pair.current, pair.prior, { accept: (key) => !skip(key) }) : moversLens([], []);
    const events = deriveEvents({
      nhiByMonitor,
      breaches: reliabilityLens(flows).breaches,
      collectionHistory: history.map((h) => ({
        cycleTs: h.cycleTs,
        failed: h.stats.failed,
        started: h.stats.started,
        throttled: h.stats.throttled,
      })),
      movers: [...movers.retransmissions, ...movers.timeouts],
    });
    const composite = compared ? compositeConditions(pair.current, pair.prior, undefined, skip) : [];

    const unavailable = [...(alarmsOk ? [] : ['alarms']), ...(metricsOk ? [] : ['metrics'])];

    return Response.json({ alarms, events, composite, compared, unavailable });
  } catch (e) {
    console.error('[api/alerts]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
