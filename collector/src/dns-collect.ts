import { CloudWatchLogsClient, GetQueryResultsCommand, StartQueryCommand, StopQueryCommand } from '@aws-sdk/client-cloudwatch-logs';
import { PutCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { aggregateDns, failRateOf, latencyOf, type DnsAggregate, type DnsClusterStat } from './dns.js';
import { CORE_LINE, coreRecord, latencyStep, resolverRecord, type DnsRecord, type LatencyStep, type Row } from './dns-parse.js';
import { markSearched } from './dns-search.js';
import type { ClusterNodes } from './onboard.js';
import type { FlowEdge } from './types.js';

export interface CollectDnsOpts {
  /** The configured clusters; what other instances ask counts for the whole only. */
  clusters: string[];
  nodes: ClusterNodes;
  coreDnsGroups: string[]; resolverGroup: string;
  /** The clusters whose VPC writes the Resolver log: only so a cluster without a query differs from one without a log. */
  resolverClusters: string[];
  startTime: number; endTime: number;          // epoch seconds (Logs Insights)
  flows?: FlowEdge[];                          // names their addresses
  pollDelayMs?: number; maxPolls?: number;
}
export interface DnsResult { all: DnsAggregate; clusters: Map<string, DnsAggregate> }

// The log service counts, so that every query of the time is in the figures: one cluster can write a
// million lines in 16 minutes, and an answer has at most 10,000 rows.
const MAX_ROWS = 10000;
// The log group has the lines of every Pod, and any of them could write one that looks like a query.
const CORE_LINES = `filter kubernetes.namespace_name = "kube-system" and kubernetes.container_name = "coredns" | filter @message like / IN / | parse @message /${CORE_LINE.source}/`;
const CORE_COUNT = `${CORE_LINES} | filter ispresent(rcode) | stats count(*) as n by client, name, type, rcode | sort n desc`;
// 20 steps for each factor of e are about 5 % wide, fine enough for a percentile.
const CORE_LATENCY = `${CORE_LINES} | filter ispresent(dur) | stats count(*) as n, avg(dur) as mean, max(dur) as top by floor(log(dur * 1000000 + 1) * 20) as step`;
const RESOLVER_COUNT = 'stats count(*) as n, latest(@message) as message by query_name, query_type, rcode, srcaddr, srcids.instance as instance | sort n desc';
/** The response times come from the last minutes: enough queries, and a third of the log to read. */
const LATENCY_SECONDS = 300;
const TTL_SECONDS = 7 * 86400;

/** `cut`: there were more rows than the log service lists. */
interface Answer { rows: Row[]; cut: boolean }
const NOTHING: Answer = { rows: [], cut: false };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const logError = (msg: string, more: object) => console.error(JSON.stringify({ level: 'error', msg, ...more }));

/** The rows, or null when the log service gave no answer. A log group that does not exist has no rows. */
async function runInsights(logs: CloudWatchLogsClient, group: string, query: string,
  o: { startTime: number; endTime: number; pollDelayMs: number; maxPolls: number }): Promise<Answer | null> {
  try {
    const { queryId } = await logs.send(new StartQueryCommand({ logGroupName: group, queryString: query, startTime: o.startTime, endTime: o.endTime, limit: MAX_ROWS }));
    for (let i = 0; i < o.maxPolls; i++) {
      const res = await logs.send(new GetQueryResultsCommand({ queryId }));
      if (res.status === 'Complete') {
        const rows = (res.results ?? []).map((row) => Object.fromEntries(row.map(({ field, value }) => [field, value])));
        const cut = rows.length === MAX_ROWS;
        if (cut) console.warn(JSON.stringify({ level: 'warn', msg: 'dns rows cut off', group, rows: MAX_ROWS }));
        return { rows, cut };
      }
      if (res.status !== 'Running' && res.status !== 'Scheduled') {
        logError('insights query terminal', { group, status: res.status });
        return null;
      }
      if (i < o.maxPolls - 1 && o.pollDelayMs > 0) await sleep(o.pollDelayMs);
    }
    await logs.send(new StopQueryCommand({ queryId })).catch(() => {});
    logError('insights query poll cap reached', { group });
    return null;
  } catch (e) {
    const { name, message } = e as Error;
    logError('insights query failed', { group, error: name, detail: message });
    return name === 'ResourceNotFoundException' ? NOTHING : null;
  }
}

/** The cluster of a Container Insights log group, `/aws/containerinsights/<cluster>/application`. */
const clusterOfGroup = (group: string) => /^\/aws\/containerinsights\/([^/]+)\//.exec(group)?.[1];
const isSet = <T>(value: T | null): value is T => value !== null;

/**
 * The DNS queries of each cluster and of all together, or null when one query got no answer.
 *
 * A cluster has the log of its CoreDNS or that of the Route 53 Resolver, which sees only what CoreDNS
 * passes on. Where both exist, only CoreDNS counts: otherwise a query that was passed on counts twice.
 */
export async function collectDns(logs: CloudWatchLogsClient, opts: CollectDnsOpts): Promise<DnsResult | null> {
  const { clusters, nodes, resolverClusters, flows, startTime, endTime } = opts;
  const o = { startTime, endTime, pollDelayMs: opts.pollDelayMs ?? 2000, maxPolls: opts.maxPolls ?? 30 };
  const [resolverAnswer, ...cores] = await Promise.all([
    opts.resolverGroup ? runInsights(logs, opts.resolverGroup, RESOLVER_COUNT, o) : NOTHING,
    ...opts.coreDnsGroups.map(async (group) => {
      const [counted, latency] = await Promise.all([runInsights(logs, group, CORE_COUNT, o),
        runInsights(logs, group, CORE_LATENCY, { ...o, startTime: Math.max(startTime, endTime - LATENCY_SECONDS) })]);
      return { cluster: clusterOfGroup(group), counted, latency };
    }),
  ]);
  if (!resolverAnswer || cores.some((core) => !core.counted || !core.latency)) return null;

  const clusterOf = (instance: string | undefined) => {
    const cluster = nodes.get(instance ?? '');
    return cluster && clusters.includes(cluster) ? cluster : undefined;
  };
  const resolver = resolverAnswer.rows.map((row) => resolverRecord(row, clusterOf(row.instance))).filter(isSet);

  const minutes = Math.round((endTime - startTime) / 60);
  const marked = clusters.length > 1;
  const counted: DnsRecord[] = [], logged: DnsRecord[] = [], latency: LatencyStep[] = [];
  const byCluster: DnsClusterStat[] = [], items = new Map<string, DnsAggregate>();
  const take = (cluster: string | null, source: DnsRecord['source'], records: DnsRecord[], steps: LatencyStep[], both: DnsRecord[]) => {
    counted.push(...records); logged.push(...both); latency.push(...steps);
    byCluster.push({ cluster, source, ...failRateOf(records), p95: steps.length ? latencyOf(steps).p95 : null });
  };
  for (const cluster of [...clusters].sort()) {
    const own = cores.filter((core) => core.cluster === cluster);
    const core = markSearched(own.flatMap((c) => c.counted!.rows.map((row) => coreRecord(row, cluster))).filter(isSet));
    const steps = own.flatMap((c) => c.latency!.rows.map(latencyStep)).filter(isSet);
    const asked = markSearched(resolver.filter((record) => record.cluster === cluster));
    if (!core.length && !asked.length && !resolverClusters.includes(cluster)) continue;
    const records = core.length ? core : asked;
    take(cluster, core.length ? 'coredns' : 'resolver', records, steps, [...core, ...asked]);
    const cut = core.length ? own.some((c) => c.counted!.cut) : resolverAnswer.cut;
    items.set(cluster, { ...aggregateDns(records, { latency: steps, logged: [...core, ...asked] }), minutes, ...(cut && { cut }) });
  }
  const others = markSearched(resolver.filter((record) => !record.cluster));
  if (others.length) take(null, 'resolver', others, [], others);

  const cut = [...items.values()].some((dns) => dns.cut) || (others.length > 0 && resolverAnswer.cut);
  const all: DnsAggregate = { ...aggregateDns(counted, { latency, logged, flows, marked }), minutes, clusters: [...items.keys()], byCluster, ...(cut && { cut }) };
  console.log(JSON.stringify({ level: 'info', msg: 'dns collected', resolverRows: resolverAnswer.rows.length, byCluster }));
  return { all, clusters: items };
}

/** One item per cluster and one for all. Without any query the stored figures stay. */
export async function storeDns(ddb: DynamoDBDocumentClient, table: string, { all, clusters }: DnsResult, now: Date): Promise<void> {
  if (!all.enabled) {
    console.log(JSON.stringify({ level: 'info', msg: 'no dns query, the stored figures stay' }));
    return;
  }
  const put = (sk: string, dns: DnsAggregate, ttl?: number) => ddb.send(new PutCommand({ TableName: table,
    Item: { pk: 'DNS#latest', sk, dns, cycleTs: now.toISOString(), ...(ttl && { ttl }) } }));
  const ttl = Math.floor(now.getTime() / 1000) + TTL_SECONDS;
  const written = await Promise.allSettled([...clusters].map(([cluster, dns]) => put(cluster, dns, ttl)));
  await put('all', all);
  const failed = written.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}
