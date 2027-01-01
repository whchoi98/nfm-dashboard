import type { DnsRecord, LatencyStep } from './dns-parse.js';
import type { FlowEdge } from './types.js';

export interface DnsSourceStat { latencyP50: number; latencyP95: number; latencySampleCount: number; failRate: number; count: number }
/** `p95` is null without response times, `failRate` without a query. */
export interface DnsClusterStat { cluster: string | null; source: 'coredns' | 'resolver'; count: number; failRate: number | null; p95: number | null }
export interface DnsAggregate {
  enabled: boolean;
  topDomains: { name: string; count: number; internal: boolean }[];
  failures: { key: string; label: string; nxdomain: number; servfail: number; total: number; failRate: number }[];
  latency: { p50: number; p90: number; p95: number; max: number; count: number };
  queryTypes: { type: string; count: number }[];
  resolution: { nodes: { name: string }[]; links: { source: number; target: number; value: number }[] };
  nameFlow: { ip: string; name: string }[];
  bySource: { coredns: DnsSourceStat; resolver: DnsSourceStat };
  /** How long the counted time is. */
  minutes?: number;
  /** The log service had more rows than it lists: queries are missing, the rarest first. */
  cut?: true;
  /** Only in the item of all clusters: those of which a log tells something, and their figures. */
  clusters?: string[];
  byCluster?: DnsClusterStat[];
}
export interface AggregateOpts {
  flows?: FlowEdge[];
  latency?: LatencyStep[];
  /** What both logs have, for the comparison of the sources; `records` are those that count. */
  logged?: DnsRecord[];
  /** Adds the cluster to what is only unique inside of it: a namespace and the address of a Pod. */
  marked?: boolean;
}

/** An item of DynamoDB holds 400 KB; its numbers and names take less room there than in JSON. */
const MAX_BYTES = 350_000;
const MAX_FAILURES = 500, MAX_LINKS = 1000, MAX_NAMED = 1000, MAX_DOMAINS = 50, MAX_TYPES = 50;
const UNKNOWN = 'unknown';

const internalName = (name: string) => name.endsWith('.cluster.local') || name.endsWith('.internal');
const namespaceOf = (name: string) => /^[^.]+\.([^.]+)\.svc\.cluster\.local$/.exec(name)?.[1];
const isFailed = (record: DnsRecord) => !record.searched && (record.rcode === 'NXDOMAIN' || record.rcode === 'SERVFAIL');
const sum = (records: DnsRecord[]) => records.reduce((total, r) => total + r.count, 0);

/** All queries, and the share that failed of those that were more than a step of the search list; null without one. */
export function failRateOf(records: DnsRecord[]): { count: number; failRate: number | null } {
  const judged = sum(records.filter((record) => !record.searched));
  return { count: sum(records), failRate: judged ? sum(records.filter(isFailed)) / judged : null };
}

export function latencyOf(steps: LatencyStep[]): DnsAggregate['latency'] {
  const sorted = [...steps].sort((a, b) => a.ms - b.ms);
  const count = sorted.reduce((total, step) => total + step.count, 0);
  const at = (percent: number) => {
    let left = Math.min(count - 1, Math.floor((percent / 100) * count));
    for (const step of sorted) { if (left < step.count) return step.ms; left -= step.count; }
    return 0;
  };
  return { p50: at(50), p90: at(90), p95: at(95), max: sorted.reduce((top, step) => Math.max(top, step.max), 0), count };
}

const add = (map: Map<string, number>, key: string, value: number) => map.set(key, (map.get(key) ?? 0) + value);

/** The figures in a size that can be stored: very long names leave room for fewer rows, the small ones go first. */
export function aggregateDns(records: DnsRecord[], opts: AggregateOpts = {}): DnsAggregate {
  for (let share = 1; ; share /= 2) {
    const dns = aggregate(records, opts, share);
    if (Buffer.byteLength(JSON.stringify(dns)) <= MAX_BYTES) return dns;
  }
}

function aggregate(records: DnsRecord[], { flows = [], latency = [], logged = records, marked = false }: AggregateOpts, share: number): DnsAggregate {
  const byName = new Map<string, number>(), byType = new Map<string, number>(), links = new Map<string, number>();
  const failures = new Map<string, { nxdomain: number; servfail: number; total: number }>();
  const addFailures = (key: string, more: { nxdomain: number; servfail: number; total: number }) => {
    const f = failures.get(key) ?? { nxdomain: 0, servfail: 0, total: 0 };
    failures.set(key, { nxdomain: f.nxdomain + more.nxdomain, servfail: f.servfail + more.servfail, total: f.total + more.total });
  };
  for (const r of records) {
    const mark = (name: string | undefined) => (name && marked && r.cluster ? `${name}@${r.cluster}` : name);
    add(byName, r.name, r.count);
    add(byType, r.qtype, r.count);
    if (!r.searched) addFailures(mark(namespaceOf(r.name) ?? r.clientIp) ?? UNKNOWN,
      { nxdomain: r.rcode === 'NXDOMAIN' ? r.count : 0, servfail: r.rcode === 'SERVFAIL' ? r.count : 0, total: r.count });
    add(links, `${r.srcId ?? mark(r.clientIp) ?? UNKNOWN} ${r.name}`, r.count);
  }

  const failed = (f: { nxdomain: number; servfail: number }) => f.nxdomain + f.servfail;
  const rest = [...failures].sort(([, a], [, b]) => failed(b) - failed(a) || b.total - a.total).slice(MAX_FAILURES * share);
  for (const [key] of rest) failures.delete(key);
  for (const [, f] of rest) addFailures(UNKNOWN, f);

  const nodes = new Map<string, number>();
  const node = (name: string) => { if (!nodes.has(name)) nodes.set(name, nodes.size); return nodes.get(name)!; };
  const drawn = [...links].sort(([, a], [, b]) => b - a).slice(0, MAX_LINKS * share).map(([pair, value]) => {
    const space = pair.indexOf(' ');
    return { source: node(pair.slice(0, space)), target: node(pair.slice(space + 1)), value };
  });

  const flowIps = new Set(flows.flatMap((flow) => [flow.a?.ip, flow.b?.ip]));
  const names = new Map<string, string>();
  for (const r of records) if (r.source === 'resolver') for (const ip of r.answerIps) if (flowIps.has(ip)) names.set(ip, r.name);

  const times = latencyOf(latency);
  const source = (which: DnsRecord['source']): DnsSourceStat => {
    const { count, failRate } = failRateOf(logged.filter((r) => r.source === which));
    const has = which === 'coredns';
    return { latencyP50: has ? times.p50 : 0, latencyP95: has ? times.p95 : 0, latencySampleCount: has ? times.count : 0, failRate: failRate ?? 0, count };
  };
  return {
    enabled: records.length > 0,
    topDomains: [...byName].map(([name, count]) => ({ name, count, internal: internalName(name) }))
      .sort((a, b) => b.count - a.count).slice(0, MAX_DOMAINS),
    failures: [...failures].map(([key, f]) => ({ key, label: key, ...f, failRate: failed(f) / f.total })).sort((a, b) => b.failRate - a.failRate),
    latency: times,
    queryTypes: [...byType].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count).slice(0, MAX_TYPES),
    resolution: { nodes: [...nodes.keys()].map((name) => ({ name })), links: drawn },
    nameFlow: [...names].slice(0, MAX_NAMED * share).map(([ip, name]) => ({ ip, name })),
    bySource: { coredns: source('coredns'), resolver: source('resolver') },
  };
}
