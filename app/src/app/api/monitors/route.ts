import { parseLensParams } from '@/lib/analytics/filters';
import { getNfmMetrics } from '@/lib/cw-metrics';
import { buildMonitorList, metricsOf, parseMonitorConfig, parseMonitorsEnv } from '@/lib/monitors';

export const dynamic = 'force-dynamic';

/**
 * GET /api/monitors → { monitors: MonitorListItem[] } sorted by traffic desc: every monitor of the
 * account, or with ?cluster= those of one cluster. A configured one without metrics is there as well.
 */
export async function GET(req: Request) {
  try {
    const { cluster } = parseLensParams(req);
    const config = parseMonitorConfig(process.env.MONITORS);
    const one = cluster && cluster !== 'all' ? cluster : null;
    const all = await getNfmMetrics();
    const monitors = buildMonitorList(one ? metricsOf(all, config, one) : all, parseMonitorsEnv(process.env.MONITORS),
      config.filter((m) => !one || m.cluster === one));
    return Response.json({ monitors });
  } catch (e) {
    console.error('[api/monitors]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
