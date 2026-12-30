import { getArchiveMetrics } from '@/lib/archive-metrics';
import { getCollectionHistory, getCollectionStatus } from '@/lib/ddb';
import type { SystemPayload } from '@/lib/system-map/state';

export const dynamic = 'force-dynamic';

/**
 * GET /api/system → SystemPayload. Not wrapped in cachedLens: it carries CloudWatch values and an age.
 * A failed CloudWatch read leaves those values null; a failed DynamoDB read fails the request.
 */
export async function GET() {
  try {
    const [status, history, archive] = await Promise.all([
      getCollectionStatus(), getCollectionHistory(24), getArchiveMetrics(),
    ]);
    const now = Date.now();
    const cycleTs = status?.cycleTs ?? null;
    const ageSeconds = cycleTs ? Math.max(0, Math.floor((now - Date.parse(cycleTs)) / 1000)) : null;
    const body: SystemPayload = {
      checkedAt: new Date(now).toISOString(),
      collect: { cycleTs, ageSeconds, stats: status?.stats ?? null },
      history,
      archive,
    };
    return Response.json(body);
  } catch (e) {
    console.error('[api/system]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
