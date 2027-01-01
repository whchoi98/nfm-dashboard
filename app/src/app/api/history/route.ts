import { HistoryValidationError, runHistoryQuery } from '@/lib/athena';
import { parseMonitorConfig } from '@/lib/monitors';

export const dynamic = 'force-dynamic';

// Empty / whitespace-only query params (e.g. a UI clearing a filter field sends
// `?monitor=`) are treated as absent, not as an invalid filter value.
function clean(v: string | null): string | undefined {
  const s = v?.trim();
  return s ? s : undefined;
}

/** The monitors of the chosen cluster; undefined for all of them. */
function monitorsOf(cluster: string | undefined): string[] | undefined {
  if (cluster === undefined || cluster === 'all') return undefined;
  const names = parseMonitorConfig(process.env.MONITORS).filter((m) => m.cluster === cluster).map((m) => m.name);
  if (names.length === 0) throw new HistoryValidationError('cluster');
  return names;
}

export async function GET(req: Request) {
  try {
    const sp = new URL(req.url).searchParams;
    const today = new Date().toISOString().slice(0, 10);
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const limit = clean(sp.get('limit'));
    const result = await runHistoryQuery({
      from: clean(sp.get('from')) ?? sevenDaysAgo,
      to: clean(sp.get('to')) ?? today,
      monitor: clean(sp.get('monitor')),
      monitors: monitorsOf(clean(sp.get('cluster'))),
      namespace: clean(sp.get('namespace')),
      metric: clean(sp.get('metric')),
      limit: limit !== undefined ? Number(limit) : undefined,
    });
    return Response.json(result);
  } catch (e) {
    if (e instanceof HistoryValidationError) {
      return Response.json({ error: e.message, code: e.code }, { status: 400 });
    }
    console.error('[api/history]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
