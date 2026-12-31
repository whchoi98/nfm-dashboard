// RTT per monitor from CloudWatch, for the latency tab and the chat. The queries per connection
// have no RTT most of the time, the metrics of the monitors do.
import { getNfmMetrics } from '@/lib/cw-metrics';
import { rttByMonitor, type MonitorRttPayload } from '@/lib/monitors';
import { GRAIN_SWITCH_BUCKETS, parseBuckets } from '@/lib/analytics/filters';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const buckets = parseBuckets(req);
    const hourly = buckets > GRAIN_SWITCH_BUCKETS;
    const metrics = await getNfmMetrics(buckets * 5, { periodSeconds: hourly ? 3600 : 300 });
    const payload: MonitorRttPayload = { hourly, monitors: rttByMonitor(metrics) };
    return Response.json(payload);
  } catch (e) {
    console.error('[api/analytics/latency/monitors]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
