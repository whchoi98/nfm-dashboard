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
 * log and one cluster.
 */
export function markSearched(records: DnsRecord[]): DnsRecord[] {
  const last = new Map<string, number>();
  for (const { name } of records) for (const { asked, place } of readings(name)) last.set(asked, Math.max(place, last.get(asked) ?? 0));
  return records.map((record) => (record.rcode === 'NXDOMAIN' && readings(record.name).some(({ asked, place }) => last.get(asked)! > place)
    ? { ...record, searched: true } : record));
}
