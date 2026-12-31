import { cachedLens, getFlowsWindowPair, lensCacheKey } from '@/lib/ddb';
import { DEFAULT_SIGMA } from '@/lib/analytics/anomalies';
import { attentionItems } from '@/lib/analytics/attention';
import { lackingMonitors, notComparable } from '@/lib/analytics/comparison';
import { comparable, positiveParam } from '@/lib/analytics/filters';
import { DEFAULT_RETRANS_RATE, DEFAULT_TIMEOUT_RATE } from '@/lib/analytics/reliability';
import { parseMonitorsEnv } from '@/lib/monitors';

export const dynamic = 'force-dynamic';

/** The last hour against the hour before: "now" does not follow the page's range. */
const BUCKETS = 12;

/**
 * GET /api/attention → { items, observed, compared, notCompared }. `observed`: the last hour holds
 * data at all. `compared`: both hours are complete enough for spikes, composite and
 * missing signals; without it only the threshold signals are listed. `notCompared`: the clusters for
 * which that holds although the others are compared. ?retrans=, ?timeout=, ?sigma= as in /api/anomalies.
 * The namespace filter is applied by the screen, which also counts what it hides.
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const opts = {
      retransThreshold: positiveParam(url, 'retrans', DEFAULT_RETRANS_RATE),
      timeoutThreshold: positiveParam(url, 'timeout', DEFAULT_TIMEOUT_RATE),
      sigma: positiveParam(url, 'sigma', DEFAULT_SIGMA),
    };
    const body = await cachedLens(lensCacheKey('attention', req.url), async () => {
      const { current, prior } = await getFlowsWindowPair(BUCKETS);
      const pair = { current, prior };
      const compared = comparable(pair, BUCKETS);
      const clusters = parseMonitorsEnv(process.env.MONITORS);
      return {
        items: attentionItems(current, compared ? prior : [], { ...opts, skip: notComparable(pair, BUCKETS) }),
        observed: current.length > 0,
        compared,
        notCompared: compared ? lackingMonitors(pair, BUCKETS).flatMap((m) => clusters[m] ?? []).sort() : [],
      };
    });
    return Response.json(body);
  } catch (e) {
    console.error('[api/attention]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
