import { getNfmMetrics, isNfmMetricsCached } from '@/lib/cw-metrics';
import { getCollectionStatus, getFlowsWindow, isFlowsWindowCached } from '@/lib/ddb';
import type { TracePayload } from '@/lib/system-map/state';

export const dynamic = 'force-dynamic';

const elapsed = (since: number) => Math.round(performance.now() - since);

async function timed(read: () => Promise<unknown>): Promise<{ ok: boolean; ms: number }> {
  const start = performance.now();
  try {
    await read();
    return { ok: true, ms: elapsed(start) };
  } catch (e) {
    console.error('[api/system/trace]', e); // the body never carries the error
    return { ok: false, ms: elapsed(start) };
  }
}

/**
 * GET /api/system/trace → TracePayload: runs the reads of the operations home once and times each.
 * Never cached: the times are those of this request. A failed read is ok: false, not an error status.
 */
export async function GET() {
  const start = performance.now();
  // Both checks come before the read that fills their cache.
  const metricsCached = isNfmMetricsCached(60);
  let flowsCached = false;
  const [record, flows, cloudwatch] = await Promise.all([
    timed(getCollectionStatus),
    // The check may read the latest collection from DynamoDB, so it belongs to the time of the flows.
    timed(async () => {
      flowsCached = await isFlowsWindowCached(12);
      await getFlowsWindow(12);
    }),
    timed(() => getNfmMetrics(60)),
  ]);
  const body: TracePayload = { serverMs: elapsed(start), record, flows: { ...flows, cached: flowsCached },
    cloudwatch: { ...cloudwatch, cached: metricsCached } };
  return Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
}
