// RTT per monitor from CloudWatch, for the latency tab and the chat. The queries per connection
// have no RTT most of the time, the metrics of the monitors do.
import { getNfmMetrics } from '@/lib/cw-metrics';
import { metricsOf, parseMonitorConfig, rttByMonitor, type MonitorRttPayload } from '@/lib/monitors';
import { GRAIN_SWITCH_BUCKETS, parseLensParams } from '@/lib/analytics/filters';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const { buckets, cluster } = parseLensParams(req);
    const hourly = buckets > GRAIN_SWITCH_BUCKETS;
    const metrics = await getNfmMetrics(buckets * 5, { periodSeconds: hourly ? 3600 : 300 });
    const payload: MonitorRttPayload = { hourly, monitors: rttByMonitor(metricsOf(metrics, parseMonitorConfig(process.env.MONITORS), cluster)) };
    return Response.json(payload);
  } catch (e) {
    console.error('[api/analytics/latency/monitors]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
