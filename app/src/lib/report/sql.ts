// The archive queries of the report. They only add up; rankings and rules are in build.ts and
// actions.ts. Two monitors report the same flows, so a flow is its largest value per bucket.
// Texts from outside are the namespace and the configured names, which safeLiteral checks.
import { ARCHIVE_TABLE, monitorIn, safeLiteral } from '../athena';
import { MIN_EVENTS } from '../analytics/aggregate';
import { WORKLOAD_SUFFIXES } from '../topology-map/names';
import { addDays, startMs, type Days, type Period } from './period';

const BUCKET_MS = 300_000;
const iso = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');

/**
 * Monitors with their cluster. `only`: nothing but them is read, for the report of one cluster. Otherwise
 * everything is read and the names carry the cluster. Without it the archive is taken as one cluster.
 */
export interface ReportClusters { only: boolean; monitors: [monitor: string, cluster: string][] }

/** The rows of some Korean days: whole partitions first, then the exact buckets. */
function rowsOf(from: string, to: string, clusters?: ReportClusters): string {
  const [start, end] = [startMs(from), startMs(addDays(to, 1))];
  return `dt BETWEEN '${iso(start).slice(0, 10)}' AND '${iso(end - 1).slice(0, 10)}'`
    + ` AND bucket >= '${iso(start)}' AND bucket < '${iso(end)}'`
    + (clusters?.only ? ` AND ${monitorIn(clusters.monitors.map(([name]) => name))}` : '');
}
const bothPeriods = (p: Period, clusters?: ReportClusters) => rowsOf((p.prior ?? p).from, p.to, clusters);

const inNamespace = (ns: string, a: string, b: string) => {
  const literal = safeLiteral(ns, 'namespace');
  return `(${a} = ${literal} OR ${b} = ${literal})`;
};

const scopeOf = (ns: string | null) =>
  (ns === null ? '' : ` AND ${inNamespace(ns, 'a_pod_namespace', 'b_pod_namespace')}`);

// What the archive has of each end, with the short names of pairsSql.
const FIELDS = { ns: 'pod_namespace', pod: 'pod_name', svc: 'service_name', inst: 'instance_id', vpc: 'vpc_id', ip: 'ip' };
const eachField = (text: (side: 'a' | 'b', short: string, column: string) => string) =>
  (['a', 'b'] as const).flatMap((side) => Object.entries(FIELDS).map(([short, column]) => text(side, short, column))).join(', ');

const isSeveral = (clusters?: ReportClusters): clusters is ReportClusters => clusters !== undefined && !clusters.only;

/**
 * Where the reports come from, and what makes one flow of those about it. The hash is made of the names of
 * the pods. With several clusters it says too little, as two of them can have the same names, and too much,
 * as of a flow between two each monitor names its own end only. So a flow with a name is its two addresses
 * and the port, as in countOnce, and both reports get the same end on the same side.
 */
function reports(where: string, clusters?: ReportClusters): { from: string; key: string } {
  if (!isSeveral(clusters)) return { from: `${ARCHIVE_TABLE}\n  WHERE ${where}`, key: 'bucket, metric, category, edge_hash' };
  const cluster = `CASE monitor ${clusters.monitors.map(([name, of]) =>
    `WHEN ${safeLiteral(name, 'monitor')} THEN ${safeLiteral(of, 'cluster')}`).join(' ')} END`;
  const names = ['a_pod_name', 'a_service_name', 'b_pod_name', 'b_service_name'].map((c) => `coalesce(${c}, '')`).join(', ');
  const place = (s: 'a' | 'b') => `concat(coalesce(${s}_vpc_id, ''), '/', coalesce(${s}_ip, '')) ${s}_place`;
  return {
    key: 'bucket, metric, category, edge',
    from: `(SELECT bucket, metric, category, value, cluster,
    if(placed, concat(coalesce(CAST(target_port AS varchar), ''), '|', least(a_place, b_place), '|', greatest(a_place, b_place)), edge_hash) edge,
    ${eachField((s, _, column) => `if(placed AND a_place > b_place, ${s === 'a' ? 'b' : 'a'}_${column}, ${s}_${column}) ${s}_${column}`)}
    FROM (SELECT *, coalesce(${cluster}, '') cluster, ${place('a')}, ${place('b')},
      concat(${names}) <> '' AND coalesce(a_ip, '') <> '' AND coalesce(b_ip, '') <> '' placed
      FROM ${ARCHIVE_TABLE} WHERE ${where}))`,
  };
}

const HOUR = 'CAST(substr(bucket, 12, 2) AS integer)';
/** The Korean day of a bucket: from 15:00 UTC on it is the next one. */
const DAY = `if(substr(bucket, 12, 2) < '15', substr(bucket, 1, 10), CAST(date_add('day', 1, date(substr(bucket, 1, 10))) AS varchar))`;
/** The place of a bucket in its Korean day, 0 to 287. */
const INDEX = `((${HOUR} + 9) % 24) * 12 + CAST(substr(bucket, 15, 2) AS integer) / 5`;

const sumOf = (metric: string, when = 'true') => `sum(if(metric = '${metric}' AND ${when}, v, 0))`;
const COUNTS = ['DATA_TRANSFERRED', 'RETRANSMISSIONS', 'TIMEOUTS'];
const sums = (names: string[], when?: string) => COUNTS.map((m, i) => `${sumOf(m, when)} ${names[i]}`).join(', ');

/**
 * kind, name, buckets, until: how many 5-minute buckets each `day` of both periods has, how many
 * each `monitor` reported in the period, and each `gap` of the period (first missing bucket, how
 * many, first one that is there again). With clusters also how many each monitor reported `before` it.
 */
export function coverageSql(p: Period, clusters?: ReportClusters): string {
  const split = startMs(p.from);
  const inPeriod = `bucket >= '${iso(split)}'`;
  return `WITH seen AS (SELECT DISTINCT bucket, monitor FROM ${ARCHIVE_TABLE} WHERE ${bothPeriods(p, clusters)}),
buckets AS (SELECT DISTINCT bucket FROM seen),
steps AS (SELECT from_iso8601_timestamp(bucket) at, from_iso8601_timestamp(lead(bucket, 1, '${iso(startMs(addDays(p.to, 1)))}') OVER (ORDER BY bucket)) next
  FROM (SELECT bucket FROM buckets WHERE ${inPeriod} UNION ALL SELECT '${iso(split - BUCKET_MS)}'))
SELECT 'day' kind, ${DAY} name, count(*) buckets, '' until FROM buckets GROUP BY 2
UNION ALL SELECT 'monitor', monitor, count(*), '' FROM seen WHERE ${inPeriod} GROUP BY 2
UNION ALL SELECT 'gap', to_iso8601(at + interval '5' minute), date_diff('minute', at, next) / 5 - 1, to_iso8601(next)
  FROM steps WHERE date_diff('minute', at, next) > 5${clusters
  ? `\nUNION ALL SELECT 'before', monitor, count(*), '' FROM seen WHERE NOT ${inPeriod} GROUP BY 2` : ''}`;
}

/** day, category, bytes, retransmissions, timeouts of both periods. */
export function dailySql(p: Period, ns: string | null, clusters?: ReportClusters): string {
  const { from, key } = reports(`${bothPeriods(p, clusters)}${scopeOf(ns)}`, clusters);
  return `WITH once AS (SELECT bucket, metric, category, max(value) v FROM ${from} GROUP BY ${key})
SELECT ${DAY} day, category, ${sums(['bytes', 'retransmissions', 'timeouts'])} FROM once GROUP BY 1, 2`;
}

/**
 * namespace, then bytes, retransmissions and timeouts of the period (c) and the prior one (p).
 * A flow counts for the namespace of each end, and for '' when neither end has one. With `ns` only
 * the flows of that namespace count, but every namespace has a row: the page offers them as a list.
 */
export function namespacesSql(p: Period, ns: string | null, clusters?: ReportClusters): string {
  const split = iso(startMs(p.from));
  const { from, key } = reports(bothPeriods(p, clusters), clusters);
  const inScope = ns === null ? 'true' : inNamespace(ns, 'a_ns', 'b_ns');
  return `WITH once AS (SELECT bucket, metric, max(value) v,
  max(coalesce(a_pod_namespace, '')) a_ns, max(coalesce(b_pod_namespace, '')) b_ns
  FROM ${from} GROUP BY ${key}),
ends AS (SELECT bucket, metric, v, a_ns, b_ns,
  if(a_ns = '' AND b_ns = '', ARRAY[''], array_remove(array_distinct(ARRAY[a_ns, b_ns]), '')) names FROM once)
SELECT namespace, ${sums(['cb', 'cr', 'ct'], `bucket >= '${split}' AND ${inScope}`)},
  ${sums(['pb', 'pr', 'pt'], `bucket < '${split}' AND ${inScope}`)}
FROM ends CROSS JOIN UNNEST(names) AS u (namespace) GROUP BY namespace`;
}

// workloadName() of lib/topology-map/names.ts in SQL.
const workload = (pod: string) =>
  `CASE ${WORKLOAD_SUFFIXES.map(({ source }) =>
    `WHEN regexp_like(${pod}, '${source}') THEN regexp_replace(${pod}, '${source}')`).join(' ')} ELSE ${pod} END`;

/**
 * One end of a flow: `w:<namespace>/<service or workload>` (with `mark`, `@<cluster>`, behind it), `i:<instance>`, `a:<address in a VPC>` or
 * `x:<category>` for what is outside. The page writes the words (text.ts).
 */
const end = (s: 'a' | 'b', mark: string) => `CASE
  WHEN ${s}_svc <> '' THEN 'w:' || ${s}_ns || '/' || ${s}_svc${mark}
  WHEN ${s}_pod <> '' THEN 'w:' || ${s}_ns || '/' || coalesce(${s}_known.svc, ${workload(`${s}_pod`)})${mark}
  WHEN ${s}_inst <> '' THEN 'i:' || ${s}_inst
  WHEN ${s}_vpc <> '' THEN 'a:' || ${s}_ip
  WHEN category IN ('AMAZON_S3', 'AMAZON_DYNAMODB', 'INTER_REGION') THEN 'x:' || category
  ELSE 'x:UNCLASSIFIED' END`;

/**
 * One row per pair of ends in one period, without direction: x, y, bytes, retransmissions, timeouts,
 * bytes of the billed categories, how many outside `addresses`, how many `pods` with timeouts, and
 * `days`: `day|bytes|retransmissions|timeouts|n|t1|t2|r1|r2` for each day with at least MIN_EVENTS of
 * one kind. n buckets had timeouts; t1 to t2 are the first and last of them in the day (0 to 287),
 * r1 to r2 the same for retransmissions. Two periods are two queries: together one took 9 to 11 s
 * for two months, side by side they take the time of one month. With several clusters there is one more
 * column: the clusters whose monitors reported the pair, empty when only a monitor of VPCs did.
 */
export function pairsSql(days: Days, ns: string | null, clusters?: ReportClusters): string {
  const rows = rowsOf(days.from, days.to, clusters);
  const several = isSeveral(clusters);
  // A report of one cluster does not have the namespace of an end in another one, so the choice waits for both.
  const { from, key } = reports(`${rows}${several ? '' : scopeOf(ns)}`, clusters);
  const chosen = several && ns !== null ? ` HAVING ${inNamespace(ns, 'max(a_pod_namespace)', 'max(b_pod_namespace)')}` : '';
  /** A part of the query that is there only for several clusters. */
  const also = (text: string) => (several ? text : '');
  const mark = (s: 'a' | 'b') => also(` || if(${s}_cluster = '', '', '@' || ${s}_cluster)`);
  const edge = several ? 'edge' : 'edge_hash';
  const billed = (category: string) => `sum(if(category = '${category}', bytes, 0))`;
  const podsOf = (s: 'a' | 'b') => `coalesce(array_agg(DISTINCT ${s}_pod) FILTER (WHERE t > 0), ARRAY[''])`;
  const distinct = (column: string) => `cardinality(array_remove(array_distinct(flatten(array_agg(${column}))), ''))`;
  const texts = (...values: string[]) => values.map((v) => `coalesce(CAST(${v} AS varchar), '')`).join(', ');
  // One chain of steps: Athena would run a step again for every place that reads it.
  // At most two clusters report a flow (c1, c2). A bucket that only the monitor of all VPCs reported gets the
  // cluster of a name from the other buckets of its day.
  return `WITH once AS (SELECT bucket, metric, category, ${edge}, max(value) v,
  ${eachField((s, short, column) => `max(coalesce(${s}_${column}, '')) ${s}_${short}`)}${also(`,
  max(if(a_pod_name <> '' OR a_service_name <> '', cluster, '')) a_cluster, max(if(b_pod_name <> '' OR b_service_name <> '', cluster, '')) b_cluster,
  coalesce(min(nullif(cluster, '')), '') c1, max(cluster) c2`)}
  FROM ${from} GROUP BY ${key}${chosen}),
edges AS (SELECT ${DAY} day, category, ${edge}${also(", max(a_cluster) a_cluster, max(b_cluster) b_cluster, coalesce(min(nullif(c1, '')), '') c1, max(c2) c2")}, ${sums(['bytes', 'r', 't'])},
  array_agg(${INDEX}) FILTER (WHERE metric = 'TIMEOUTS' AND v > 0) tb,
  min(${INDEX}) FILTER (WHERE metric = 'RETRANSMISSIONS' AND v > 0) r1,
  max(${INDEX}) FILTER (WHERE metric = 'RETRANSMISSIONS' AND v > 0) r2,
  ${eachField((s, short) => `max(${s}_${short}) ${s}_${short}`)}
  FROM once GROUP BY 1, 2, 3${also(', a_pod, b_pod')}),
services AS (SELECT ${also('cluster, ')}ns, pod, min(svc) svc
  FROM (SELECT DISTINCT ${also('cluster, ')}a_pod_namespace, a_pod_name, a_service_name, b_pod_namespace, b_pod_name, b_service_name
    FROM ${reports(`${rows} AND (a_service_name <> '' OR b_service_name <> '')`, clusters).from})
  CROSS JOIN UNNEST(ARRAY[a_pod_namespace, b_pod_namespace], ARRAY[a_pod_name, b_pod_name],
    ARRAY[a_service_name, b_service_name]) AS u (ns, pod, svc)
  WHERE pod <> '' AND svc <> '' GROUP BY 1, 2${also(', 3')}),
named AS (SELECT day, category, bytes, r, t, tb, r1, r2, a_pod, b_pod, a_ip, b_ip, ${also('c1, c2, ')}${end('a', mark('a'))} a, ${end('b', mark('b'))} b
  FROM edges LEFT JOIN services a_known ON ${also('a_known.cluster = a_cluster AND ')}a_known.ns = a_ns AND a_known.pod = a_pod
  LEFT JOIN services b_known ON ${also('b_known.cluster = b_cluster AND ')}b_known.ns = b_ns AND b_known.pod = b_pod),
days AS (SELECT least(a, b) x, greatest(a, b) y, day, sum(bytes) bytes, sum(r) r, sum(t) t,
  ${billed('INTER_AZ')} az, ${billed('INTER_VPC')} vpc, ${billed('INTER_REGION')} region,
  array_distinct(flatten(array_agg(coalesce(tb, ARRAY[])))) tb, min(r1) r1, max(r2) r2,
  array_agg(DISTINCT CASE WHEN a LIKE 'x:%' THEN a_ip WHEN b LIKE 'x:%' THEN b_ip ELSE '' END) ips,
  array_union(${podsOf('a')}, ${podsOf('b')}) pods${also(', array_union(array_agg(DISTINCT c1), array_agg(DISTINCT c2)) clusters')}
  FROM named GROUP BY 1, 2, 3)
SELECT x, y, sum(bytes) bytes, sum(r) retransmissions, sum(t) timeouts,
  sum(az) inter_az, sum(vpc) inter_vpc, sum(region) inter_region,
  ${distinct('ips')} addresses, ${distinct('pods')} pods,
  coalesce(array_join(array_agg(concat_ws('|', day, ${texts('bytes', 'r', 't', 'cardinality(tb)', 'array_min(tb)', 'array_max(tb)', 'r1', 'r2')})
    ORDER BY day) FILTER (WHERE r >= ${MIN_EVENTS} OR t >= ${MIN_EVENTS}), ';'), '') days${also(",\n  array_join(array_remove(array_sort(array_distinct(flatten(array_agg(clusters)))), ''), ',') clusters")}
FROM days GROUP BY 1, 2`;
}
