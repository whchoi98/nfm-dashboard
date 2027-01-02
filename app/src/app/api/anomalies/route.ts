import { cachedLens, getFlowsWindowPair, GRAIN_SWITCH_BUCKETS, lensCacheKey } from '@/lib/ddb';
import { applyFlowFilters, comparable, parseLensParams, positiveParam } from '@/lib/analytics/filters';
import { entitiesOf } from '@/lib/analytics/aggregate';
import { DEFAULT_SIGMA, detectAnomalies } from '@/lib/analytics/anomalies';
import { notComparable } from '@/lib/analytics/comparison';
import { DEFAULT_RETRANS_RATE, DEFAULT_TIMEOUT_RATE, errorRates } from '@/lib/analytics/reliability';
import { parseMonitorsEnv } from '@/lib/monitors';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const { buckets, cluster, namespace, category } = parseLensParams(req);
    // Thresholds/σ come from the Settings page via query params; the
    // reliability lens defaults (10/5) + σ=3 apply when absent/invalid.
    const url = new URL(req.url);
    const opts = {
      retransThreshold: positiveParam(url, 'retrans', DEFAULT_RETRANS_RATE),
      timeoutThreshold: positiveParam(url, 'timeout', DEFAULT_TIMEOUT_RATE),
      sigma: positiveParam(url, 'sigma', DEFAULT_SIGMA),
    };
    const body = await cachedLens(lensCacheKey('anomalies', req.url), async () => {
      // Two adjacent windows of `buckets` each; namespace/category apply to BOTH.
      const { current, prior } = await getFlowsWindowPair(buckets, { paths: false, cluster });
      const compared = comparable({ current, prior }, buckets);
      // Over 3h a partial window means a retention hole: nothing is checked.
      if (!compared && buckets > GRAIN_SWITCH_BUCKETS) {
        return { anomalies: [], insufficientPrior: true as const };
      }
      const clusters = parseMonitorsEnv(process.env.MONITORS);
      // Up to 3h the thresholds still hold for the current window alone.
      const judged = applyFlowFilters(current, { namespace, category });
      const before = compared ? applyFlowFilters(prior, { namespace, category }) : [];
      const entities = entitiesOf(judged, before);
      const anomalies = detectAnomalies(judged, before,
        { ...opts, skip: notComparable({ current, prior }, buckets), clusterOf: (monitor) => clusters[monitor] }, entities);
      return { anomalies, rates: errorRates(judged, entities), ...(compared ? {} : { insufficientPrior: true as const }) };
    });
    return Response.json(body);
  } catch (e) {
    console.error('[api/anomalies]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
