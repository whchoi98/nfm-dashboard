import { getNfmMetrics, isNfmMetricsCached } from '@/lib/cw-metrics';
import { getCollectionStatus, getFlowsWindow, isFlowsWindowCached } from '@/lib/ddb';
import type { TracePayload } from '@/lib/system-map/state';

export const dynamic = 'force-dynamic';

const elapsed = (since: number) => Math.round(performance.now() - since);

/** Waits for every read, also after one has failed, so `ms` covers all of them. */
async function timed(reads: Promise<unknown>[]): Promise<{ ok: boolean; ms: number }> {
  const start = performance.now();
  const results = await Promise.allSettled(reads);
  const failures = results.filter((r) => r.status === 'rejected');
  for (const f of failures) console.error('[api/system/trace]', f.reason); // the body never carries the error
  return { ok: failures.length === 0, ms: elapsed(start) };
}

/**
 * GET /api/system/trace → TracePayload: runs the reads of the operations home once and times them.
 * Never cached: the times are those of this request. A failed source is ok: false, not an error status.
 */
export async function GET() {
  const start = performance.now();
  const cached = await isFlowsWindowCached(12); // before the reads below fill the caches
  const metricsCached = isNfmMetricsCached(60);
  const [dynamodb, cloudwatch] = await Promise.all([
    timed([getCollectionStatus(), getFlowsWindow(12)]),
    timed([getNfmMetrics(60)]),
  ]);
  const body: TracePayload = { serverMs: elapsed(start), dynamodb: { ...dynamodb, cached },
    cloudwatch: { ...cloudwatch, cached: metricsCached } };
  return Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
}
