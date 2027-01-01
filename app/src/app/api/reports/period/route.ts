import { clusterNames } from '@/lib/monitors';
import { loadReport } from '@/lib/report/load';
import { parsePeriod, PeriodError } from '@/lib/report/period';

export const dynamic = 'force-dynamic';

/** A Kubernetes namespace name. */
const NAMESPACE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;

export async function GET(req: Request) {
  try {
    const query = new URL(req.url).searchParams;
    const value = (name: string) => query.get(name)?.trim() || undefined;
    const period = parsePeriod({ type: value('type'), from: value('from'), to: value('to') }, Date.now());
    const namespace = value('ns') ?? null;
    if (namespace !== null && !NAMESPACE.test(namespace)) return Response.json({ error: 'namespace' }, { status: 400 });
    const chosen = value('cluster') ?? 'all';
    // An empty report of a cluster that nobody collects would read as if all were well.
    if (chosen !== 'all' && !clusterNames(process.env.MONITORS).includes(chosen)) return Response.json({ error: 'cluster' }, { status: 400 });
    return Response.json(await loadReport(period, namespace, chosen === 'all' ? null : chosen));
  } catch (e) {
    if (e instanceof PeriodError) return Response.json({ error: e.code }, { status: 400 });
    console.error('[api/reports/period]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
