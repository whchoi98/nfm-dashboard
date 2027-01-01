/** Queries of one client for one name, with the same type and the same answer code. */
export interface DnsRecord {
  source: 'coredns' | 'resolver'; cluster?: string; clientIp?: string; srcId?: string;
  name: string; qtype: string; rcode: string; count: number; answerIps: string[];
  /** A name that was only tried on the way to another one (dns-search.ts). */
  searched?: boolean;
}
/** One step of the response times: `count` queries that took about `ms`, the slowest of them `max`. */
export interface LatencyStep { ms: number; max: number; count: number }
/** A row of a Logs Insights answer. */
export type Row = Record<string, string | undefined>;

/**
 * A query line of CoreDNS. The same expression is part of the Logs Insights query, where Container
 * Insights has the line inside of JSON: that is why a quotation mark may have a backslash before it.
 */
export const CORE_LINE = /\] (?<client>[0-9.]+):\d+ - \d+ \\?"(?<type>\S+) \S+ (?<name>\S+) \S+ \d+ \S+ \d+\\?" (?<rcode>\S+) \S+ \d+ (?<dur>[0-9.]+)s/;

const hostName = (name: string) => name.replace(/\.$/, '');

export function coreRecord(row: Row, cluster?: string): DnsRecord | null {
  if (!row.name || !row.rcode) return null;
  return { source: 'coredns', cluster, clientIp: row.client, name: hostName(row.name), qtype: row.type ?? '?',
    rcode: row.rcode, count: Number(row.n), answerIps: [] };
}

export function resolverRecord(row: Row, cluster?: string): DnsRecord | null {
  if (!row.query_name) return null;
  return { source: 'resolver', cluster, clientIp: row.srcaddr, srcId: row.instance, name: hostName(row.query_name),
    qtype: row.query_type ?? '?', rcode: row.rcode ?? '?', count: Number(row.n), answerIps: answers(row.message) };
}

function answers(message: string | undefined): string[] {
  try {
    const list = (JSON.parse(message ?? '') as { answers?: { Rdata?: string }[] }).answers;
    return Array.isArray(list) ? list.flatMap((answer) => answer?.Rdata || []) : [];
  } catch { return []; }
}

/** The log has seconds. */
export function latencyStep(row: Row): LatencyStep | null {
  if (!row.mean || !row.top) return null;
  return { ms: Number(row.mean) * 1000, max: Number(row.top) * 1000, count: Number(row.n) };
}
