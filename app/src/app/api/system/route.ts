import { getArchiveMetrics } from '@/lib/archive-metrics';
import { getCollectionHistory, getCollectionStatus } from '@/lib/ddb';
import { judgeStatus } from '@/lib/incidents/store';
import type { SystemPayload } from '@/lib/system-map/state';

export const dynamic = 'force-dynamic';

/** Seconds since the collection; null when its time is so far ahead that a clock must be wrong. */
function ageOf(cycleTs: string, now: number): number | null {
  const age = Math.floor((now - Date.parse(cycleTs)) / 1000);
  return age < -60 ? null : Math.max(0, age);
}

/**
 * GET /api/system → SystemPayload. Not wrapped in cachedLens: it carries CloudWatch values and an age.
 * A failed read of CloudWatch or of the incidents leaves those values null; a failed read of the
 * collection fails the request.
 */
export async function GET() {
  try {
    const [status, history, archive, judge] = await Promise.all([
      getCollectionStatus(), getCollectionHistory(24), getArchiveMetrics(),
      judgeStatus().catch((e: unknown) => {
        console.error('[api/system] judge', e);
        return null;
      }),
    ]);
    const now = Date.now();
    const cycleTs = status?.cycleTs ?? null;
    const body: SystemPayload = {
      checkedAt: new Date(now).toISOString(),
      collect: { cycleTs, ageSeconds: cycleTs ? ageOf(cycleTs, now) : null, stats: status?.stats ?? null },
      history,
      archive,
      judge,
    };
    return Response.json(body);
  } catch (e) {
    console.error('[api/system]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
