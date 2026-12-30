import { getCollectionStatus } from '@/lib/ddb';

export const dynamic = 'force-dynamic';

/** GET /api/status → StatusPayload: last collection cycle and its age. Never cached. */
export async function GET() {
  try {
    const status = await getCollectionStatus();
    const cycleTs = status?.cycleTs ?? null;
    const ageSeconds = cycleTs
      ? Math.max(0, Math.floor((Date.now() - Date.parse(cycleTs)) / 1000))
      : null;
    return Response.json({ cycleTs, stats: status?.stats ?? null, ageSeconds });
  } catch (e) {
    console.error('[api/status]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
