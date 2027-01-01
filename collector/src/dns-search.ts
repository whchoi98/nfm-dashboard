import type { DnsRecord } from './dns-parse.js';

/**
 * What a Pod adds to a name, in this order, until one of them exists (`search` in its resolv.conf);
 * last comes the name as it is. Most names outside of a cluster take five queries that way.
 */
const SEARCH = [/\.[^.]+\.svc\.cluster\.local$/, /\.svc\.cluster\.local$/, /\.cluster\.local$/, /\.[^.]+\.compute\.internal$|\.ec2\.internal$/, /$/];

/** What is left of a name without each of these endings that it has, and the place of the ending. */
const readings = (name: string) => SEARCH.flatMap((ending, place) => {
  const found = ending.exec(name);
  return found ? [{ asked: name.slice(0, found.index), place }] : [];
});

/**
 * Marks the names that were tried in vain and followed by the next one. Such an NXDOMAIN belongs to
 * every healthy cluster: only the last try tells whether a name exists. The records are those of one
 * log and one cluster. In the log of CoreDNS the client is the Pod, and a search is that of one Pod: a
 * service that is gone stays a failure when another Pod looks for the same short name. The Resolver sees
 * the Pods of CoreDNS, which share the steps of a search, so there the cluster has to do.
 */
export function markSearched(records: DnsRecord[]): DnsRecord[] {
  const last = new Map<string, number>();
  const steps = ({ source, clientIp, name }: DnsRecord) =>
    readings(name).map(({ asked, place }) => ({ search: source === 'coredns' ? `${clientIp} ${asked}` : asked, place }));
  for (const record of records) for (const { search, place } of steps(record)) last.set(search, Math.max(place, last.get(search) ?? 0));
  return records.map((record) => (record.rcode === 'NXDOMAIN' && steps(record).some(({ search, place }) => last.get(search)! > place)
    ? { ...record, searched: true } : record));
}
