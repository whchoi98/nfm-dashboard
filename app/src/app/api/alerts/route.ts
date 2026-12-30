import { readAlarms } from '@/lib/cw-alarms';
import { getNfmMetrics } from '@/lib/cw-metrics';
import { getCollectionHistory, getFlowsWindow, getFlowsWindowPair } from '@/lib/ddb';
import { reliabilityLens } from '@/lib/analytics/reliability';
import { moversLens } from '@/lib/analytics/movers';
import { compositeConditions } from '@/lib/analytics/composite-conditions';
import { deriveEvents } from '@/lib/alerts';

export const dynamic = 'force-dynamic';

/**
 * GET /api/alerts → { alarms, events, composite, unavailable }: live CloudWatch alarm
 * states plus the derived event feed (NHI degradation, reliability breaches,
 * collection gaps, retrans/timeout spikes) plus the composite-condition view
 * (G5 — entities breaching >=2 signals simultaneously, a dashboard signal,
 * NOT a CloudWatch alarm). CloudWatch failures degrade to partial sections and
 * are named in `unavailable` ('alarms', 'metrics'), so that an empty list is not
 * read as "all clear" — only the DDB-backed signals failing produces a 500.
 */
export async function GET() {
  try {
    let metricsOk = true;
    const [{ alarms, ok: alarmsOk }, cwSeries, flows, pair, history] = await Promise.all([
      readAlarms(),
      getNfmMetrics().catch((e) => {
        console.error('[api/alerts] CloudWatch metrics failed; nhi events omitted', e);
        metricsOk = false;
        return {} as Awaited<ReturnType<typeof getNfmMetrics>>;
      }),
      getFlowsWindow(),
      getFlowsWindowPair(6),
      getCollectionHistory(),
    ]);

    // Degraded ⇔ the monitor's latest HealthIndicator sample > 0 (cw-metrics contract).
    const nhiByMonitor = Object.values(cwSeries)
      .filter((s) => s.metric === 'HealthIndicator')
      .map((s) => ({ monitor: s.monitor, degraded: (s.values[s.values.length - 1] ?? 0) > 0 }));

    const movers = moversLens(pair.current, pair.prior);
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
    const composite = compositeConditions(pair.current, pair.prior);

    const unavailable = [...(alarmsOk ? [] : ['alarms']), ...(metricsOk ? [] : ['metrics'])];

    return Response.json({ alarms, events, composite, unavailable });
  } catch (e) {
    console.error('[api/alerts]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
