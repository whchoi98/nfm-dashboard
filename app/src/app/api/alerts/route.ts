import { attentionNow } from '@/lib/attention-now';
import { readAlarms } from '@/lib/cw-alarms';
import { getNfmMetrics } from '@/lib/cw-metrics';
import { getCollectionHistory } from '@/lib/ddb';
import { parseLensParams } from '@/lib/analytics/filters';
import { deriveEvents } from '@/lib/alerts';
import { clusterNames, metricsOf, parseMonitorConfig, parseMonitorsEnv } from '@/lib/monitors';

export const dynamic = 'force-dynamic';

/**
 * GET /api/alerts → { alarms, events, targets, hidden, observed, compared, notCompared, silent, unavailable }: live
 * CloudWatch alarm states, degraded monitors and failed collection cycles (`events`), and the services and
 * servers to check (`targets`). The targets are those of /api/attention, with the same hours, ?retrans=,
 * ?timeout= and ?sigma=, so that no page judges a target otherwise (ADR-025); `observed`, `compared`,
 * `notCompared` (AttentionPayload) and `silent`, the clusters without data of the last hour, say how far they
 * were checked; `hidden` counts the targets of other clusters. CloudWatch failures degrade to partial
 * sections and are named in `unavailable` ('alarms', 'metrics'), so that an empty list is not read as
 * "all clear" — only the DDB-backed signals failing produces a 500.
 * With ?cluster= the targets and the monitors are those of one EKS cluster; the alarms and the collection
 * cycles belong to the whole dashboard.
 */
export async function GET(req: Request) {
  try {
    const { cluster } = parseLensParams(req);
    const one = cluster && cluster !== 'all' ? cluster : null;
    let metricsOk = true;
    const [{ alarms, ok: alarmsOk }, cwSeries, attention, history] = await Promise.all([
      readAlarms(),
      getNfmMetrics().catch((e) => {
        console.error('[api/alerts] CloudWatch metrics failed; nhi events omitted', e);
        metricsOk = false;
        return {} as Awaited<ReturnType<typeof getNfmMetrics>>;
      }),
      attentionNow(req),
      getCollectionHistory(),
    ]);

    // Degraded ⇔ the monitor's latest HealthIndicator sample > 0 (cw-metrics contract).
    const clusters = parseMonitorsEnv(process.env.MONITORS);
    const watched = one ? metricsOf(cwSeries, parseMonitorConfig(process.env.MONITORS), one) : cwSeries;
    const nhiByMonitor = Object.values(watched)
      .filter((s) => s.metric === 'HealthIndicator')
      .map((s) => ({ monitor: s.monitor, degraded: (s.values[s.values.length - 1] ?? 0) > 0, cluster: clusters[s.monitor] }));

    const events = deriveEvents({
      nhiByMonitor,
      collectionHistory: history.map((h) => ({
        cycleTs: h.cycleTs,
        failed: h.stats.failed,
        started: h.stats.started,
        throttled: h.stats.throttled,
      })),
    });
    const unavailable = [...(alarmsOk ? [] : ['alarms']), ...(metricsOk ? [] : ['metrics'])];

    const targets = one ? attention.items.filter((i) => i.clusters?.includes(one)) : attention.items;
    const collected = clusterNames(process.env.MONITORS);
    return Response.json({
      alarms,
      events,
      targets,
      hidden: attention.items.length - targets.length,
      observed: one ? attention.observedIn.includes(one) : attention.observed,
      compared: attention.compared && !(one && attention.notCompared.includes(one)),
      notCompared: one ? [] : attention.notCompared,
      // With one cluster `observed` is about it.
      silent: one || collected.length < 2 ? [] : collected.filter((c) => !attention.observedIn.includes(c)),
      unavailable,
    });
  } catch (e) {
    console.error('[api/alerts]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
