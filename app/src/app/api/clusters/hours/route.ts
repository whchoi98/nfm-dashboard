// /api/clusters/hours: retransmissions and traffic of every EKS cluster in each hour of the last seven
// days, from CloudWatch. On its own, because the range of the page does not change it.
import { retransmissionHours, WEEK_HOURS } from '@/lib/clusters';
import { getNfmMetrics } from '@/lib/cw-metrics';
import { parseMonitorConfig } from '@/lib/monitors';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const now = Date.now();
    const metrics = await getNfmMetrics(WEEK_HOURS * 60, { periodSeconds: 3600, now });
    return Response.json(retransmissionHours(metrics, parseMonitorConfig(process.env.MONITORS), now));
  } catch (e) {
    console.error('[api/clusters/hours]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
