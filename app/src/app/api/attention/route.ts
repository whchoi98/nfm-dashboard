import { attentionNow } from '@/lib/attention-now';

export const dynamic = 'force-dynamic';

/**
 * GET /api/attention → AttentionPayload (lib/attention-now.ts). Without `compared` only the threshold
 * signals are listed. ?retrans=, ?timeout=, ?sigma= as in /api/anomalies. The namespace and the cluster
 * are applied by the screen, which also counts what it hides.
 */
export async function GET(req: Request) {
  try {
    return Response.json(await attentionNow(req));
  } catch (e) {
    console.error('[api/attention]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
