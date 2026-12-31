import { cachedLens, getFlowsWindowPair, lensCacheKey } from '@/lib/ddb';
import { applyFlowFilters, comparable, parseLensParams } from '@/lib/analytics/filters';
import { notComparable } from '@/lib/analytics/comparison';
import { moversLens } from '@/lib/analytics/movers';

export const dynamic = 'force-dynamic';

/** ?named=1 keeps entities with a known namespace, and only those of ?namespace= when given. */
function namedOnly(namespace: string | null) {
  const prefix = namespace && namespace !== 'all' ? `${namespace}/` : '';
  return (key: string) => key.includes('/') && key.startsWith(prefix); // see entityKey
}

export async function GET(req: Request) {
  try {
    const { buckets, cluster, namespace, category } = parseLensParams(req);
    const accept = new URL(req.url).searchParams.get('named') === '1' ? namedOnly(namespace) : () => true;
    const data = await cachedLens(lensCacheKey('analytics/movers', req.url), async () => {
      // Two adjacent windows of `buckets` each; namespace/category apply to BOTH.
      const { current, prior } = await getFlowsWindowPair(buckets, { paths: false, cluster });
      // Partial windows report fake spikes and silences: serve the honest empty state.
      if (!comparable({ current, prior }, buckets)) {
        return { ...moversLens([], []), insufficientPrior: true as const };
      }
      const skip = notComparable({ current, prior }, buckets);
      return moversLens(
        applyFlowFilters(current, { namespace, category }),
        applyFlowFilters(prior, { namespace, category }),
        { accept: (key) => accept(key) && !skip(key) },
      );
    });
    return Response.json(data);
  } catch (e) {
    console.error('[api/analytics/movers]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
