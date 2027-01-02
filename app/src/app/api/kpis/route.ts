// /api/kpis — CloudWatch KPIs for the selected range (?buckets= 5-min buckets) of all
// configured monitors or of one cluster (?cluster=), with the NHI, a traffic trend per monitor and of all together next to
// the day before (the week before for ranges over a day), the collection status and the agent coverage. It reads no flows, and is not cached: the values come from
// CloudWatch, not from the collector cycle.
import { getCollectionStatus, getCoverage } from '@/lib/ddb';
import { getNfmMetrics, hourlyToFiveMinuteMean } from '@/lib/cw-metrics';
import {
  buildOverviewKpis,
  finishedValues,
  trafficByMonitor,
  trafficTotal,
  type KpisPayload,
} from '@/lib/overview-metrics';
import { metricsOf, parseMonitorConfig } from '@/lib/monitors';
import { GRAIN_SWITCH_BUCKETS, parseLensParams } from '@/lib/analytics/filters';

export const dynamic = 'force-dynamic';

const DAY_BUCKETS = 288;
const DAY_MS = 86_400_000;

export async function GET(req: Request) {
  try {
    const { buckets, cluster } = parseLensParams(req);
    const monitors = parseMonitorConfig(process.env.MONITORS);
    const watched = cluster && cluster !== 'all' ? monitors.filter((m) => m.cluster === cluster) : monitors;
    const hourly = buckets > GRAIN_SWITCH_BUCKETS;
    const now = Date.now();
    // null = the read failed; {} = CloudWatch has no metrics yet.
    const read = (minutes: number, periodSeconds: 300 | 3600, opts: { now: number; only?: string } = { now }) =>
      getNfmMetrics(minutes, { periodSeconds, ...opts }).then((metrics) => metricsOf(metrics, monitors, cluster)).catch((e) => {
        console.error('[api/kpis]', e);
        return null;
      });
    const grain = hourly ? 3600 : 300;
    const daysBefore = buckets > DAY_BUCKETS ? 7 : 1;
    const ranged = read(buckets * 5, grain);
    const [status, coverage, range, latest, earlier] = await Promise.all([
      getCollectionStatus(),
      getCoverage(),
      ranged,
      // NHI is the latest state; an hourly maximum would keep a past breach in it.
      hourly ? read(60, 300) : ranged,
      // Only to compare with: without it every figure is still whole, so metricsAvailable does not follow it.
      read(buckets * 5, grain, { now: now - daysBefore * DAY_MS, only: 'DataTransferred' }),
    ]);
    const series = hourly ? hourlyToFiveMinuteMean(range ?? {}) : range ?? {};
    /** The lines of a window that ends at `end`, in the unit of the KPI. */
    const trend = (metrics: typeof series, end: number) => finishedValues(metrics, end, hourly);
    const payload: KpisPayload = {
      ...buildOverviewKpis(series, { hourly, now, monitors }),
      nhi: latest ? buildOverviewKpis(latest).nhi : null,
      buckets,
      traffic: trafficByMonitor(trend(series, now)),
      total: trafficTotal(trend(series, now),
        earlier && trend(hourly ? hourlyToFiveMinuteMean(earlier) : earlier, now - daysBefore * DAY_MS), daysBefore, watched),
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
