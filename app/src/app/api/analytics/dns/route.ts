import { parseLensParams } from '@/lib/analytics/filters';
import { getDns } from '@/lib/ddb';
import type { DnsAggregate } from '@/lib/types';

export const dynamic = 'force-dynamic';

const EMPTY: DnsAggregate = { enabled: false, topDomains: [], failures: [],
  latency: { p50: 0, p90: 0, p95: 0, max: 0, count: 0 }, queryTypes: [],
  resolution: { nodes: [], links: [] }, nameFlow: [], cycleTs: null };

/** The queries of one cluster. `clusters` tells an empty answer: has it no log, or no query? */
async function ofCluster(cluster: string): Promise<DnsAggregate | null> {
  const [own, all] = await Promise.all([getDns(cluster), getDns()]);
  if (!all) return null;
  if (own && all.clusters?.includes(cluster)) return { ...own, clusters: all.clusters };
  return { ...EMPTY, clusters: (all.clusters ?? []).filter((c) => c !== cluster), cycleTs: all.cycleTs };
}

/** GET /api/analytics/dns → DnsAggregate of all clusters, or with ?cluster= of one. */
export async function GET(req: Request) {
  try {
    const { cluster } = parseLensParams(req);
    const dns = await (cluster && cluster !== 'all' ? ofCluster(cluster) : getDns());
    return Response.json(dns ?? EMPTY);
  } catch (e) {
    console.error('[api/analytics/dns]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
