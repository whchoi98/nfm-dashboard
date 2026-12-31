import { parseLensParams } from '@/lib/analytics/filters';
import { getNfmMetrics } from '@/lib/cw-metrics';
import { buildMonitorList, metricsOf, parseMonitorConfig, parseMonitorsEnv } from '@/lib/monitors';

export const dynamic = 'force-dynamic';

/**
 * GET /api/monitors → { monitors: MonitorListItem[] } sorted by traffic desc: every monitor of the
 * account, or with ?cluster= those of one cluster.
 */
export async function GET(req: Request) {
  try {
    const { cluster } = parseLensParams(req);
    const all = await getNfmMetrics();
    const metrics = cluster && cluster !== 'all' ? metricsOf(all, parseMonitorConfig(process.env.MONITORS), cluster) : all;
    const monitors = buildMonitorList(metrics, parseMonitorsEnv(process.env.MONITORS));
    return Response.json({ monitors });
  } catch (e) {
    console.error('[api/monitors]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
