// /api/kpis — CloudWatch KPIs for the selected range (?buckets= 5-min buckets) of all
// configured monitors or of one cluster (?cluster=), with the NHI, a traffic trend per monitor, the collection status and the
// agent coverage. It reads no flows, and is not cached: the values come from
// CloudWatch, not from the collector cycle.
import { getCollectionStatus, getCoverage } from '@/lib/ddb';
import { getNfmMetrics, hourlyToFiveMinuteMean } from '@/lib/cw-metrics';
import {
  buildOverviewKpis,
  closedHours,
  trafficByMonitor,
  type KpisPayload,
} from '@/lib/overview-metrics';
import { metricsOf, parseMonitorConfig } from '@/lib/monitors';
import { GRAIN_SWITCH_BUCKETS, parseLensParams } from '@/lib/analytics/filters';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const { buckets, cluster } = parseLensParams(req);
    const monitors = parseMonitorConfig(process.env.MONITORS);
    const hourly = buckets > GRAIN_SWITCH_BUCKETS;
    const now = Date.now();
    // null = the read failed; {} = CloudWatch has no metrics yet.
    const read = (minutes: number, periodSeconds: 300 | 3600) =>
      getNfmMetrics(minutes, { periodSeconds, now }).then((metrics) => metricsOf(metrics, monitors, cluster)).catch((e) => {
        console.error('[api/kpis]', e);
        return null;
      });
    const ranged = read(buckets * 5, hourly ? 3600 : 300);
    const [status, coverage, range, latest] = await Promise.all([
      getCollectionStatus(),
      getCoverage(),
      ranged,
      // NHI is the latest state; an hourly maximum would keep a past breach in it.
      hourly ? read(60, 300) : ranged,
    ]);
    const series = hourly ? hourlyToFiveMinuteMean(range ?? {}) : range ?? {};
    const payload: KpisPayload = {
      ...buildOverviewKpis(series, { hourly, now, monitors }),
      nhi: latest ? buildOverviewKpis(latest).nhi : null,
      buckets,
      traffic: trafficByMonitor(hourly ? closedHours(series, now) : series),
      status,
      coverage,
      metricsAvailable: range !== null && latest !== null,
    };
    return Response.json(payload);
  } catch (e) {
    console.error('[api/kpis]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
