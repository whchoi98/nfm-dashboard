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

/**
 * What makes one flow of the reports about it. The hash names the pods and not their cluster, so with several
 * clusters their addresses count too, as in countOnce. Flows without a pod have unique ends already.
 */
const flowKey = (clusters?: ReportClusters) => `bucket, metric, category, edge_hash${clusters && !clusters.only
  ? ", if(concat(coalesce(a_pod_name, ''), coalesce(b_pod_name, '')) = '', '', concat(coalesce(a_ip, ''), '|', coalesce(b_ip, '')))" : ''}`;

const inNamespace = (ns: string, a: string, b: string) => {
  const literal = safeLiteral(ns, 'namespace');
  return `(${a} = ${literal} OR ${b} = ${literal})`;
};

const scopeOf = (ns: string | null) =>
  (ns === null ? '' : ` AND ${inNamespace(ns, 'a_pod_namespace', 'b_pod_namespace')}`);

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
  return `WITH once AS (SELECT bucket, metric, category, max(value) v FROM ${ARCHIVE_TABLE}
  WHERE ${bothPeriods(p, clusters)}${scopeOf(ns)} GROUP BY ${flowKey(clusters)})
SELECT ${DAY} day, category, ${sums(['bytes', 'retransmissions', 'timeouts'])} FROM once GROUP BY 1, 2`;
}

/**
 * namespace, then bytes, retransmissions and timeouts of the period (c) and the prior one (p).
 * A flow counts for the namespace of each end, and for '' when neither end has one. With `ns` only
 * the flows of that namespace count, but every namespace has a row: the page offers them as a list.
 */
export function namespacesSql(p: Period, ns: string | null, clusters?: ReportClusters): string {
  const split = iso(startMs(p.from));
  const inScope = ns === null ? 'true' : inNamespace(ns, 'a_ns', 'b_ns');
  return `WITH once AS (SELECT bucket, metric, max(value) v,
  max(coalesce(a_pod_namespace, '')) a_ns, max(coalesce(b_pod_namespace, '')) b_ns
  FROM ${ARCHIVE_TABLE} WHERE ${bothPeriods(p, clusters)} GROUP BY ${flowKey(clusters)}),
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

const FIELDS = { ns: 'pod_namespace', pod: 'pod_name', svc: 'service_name', inst: 'instance_id', vpc: 'vpc_id', ip: 'ip' };
const eachField = (text: (side: 'a' | 'b', short: string, column: string) => string) =>
  (['a', 'b'] as const).flatMap((side) => Object.entries(FIELDS).map(([short, column]) => text(side, short, column))).join(', ');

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
 * column: the clusters that had a part in the pair, '' for a flow that only a monitor of VPCs reported.
 */
export function pairsSql(days: Days, ns: string | null, clusters?: ReportClusters): string {
  const rows = rowsOf(days.from, days.to, clusters);
  const named = clusters && !clusters.only;
  const clusterOf = named ? `CASE monitor ${clusters.monitors.map(([name, cluster]) =>
    `WHEN ${safeLiteral(name, 'monitor')} THEN ${safeLiteral(cluster, 'cluster')}`).join(' ')} END` : '';
  /** A part of the query that is there only for several clusters. */
  const also = (text: string) => (named ? text : '');
  const mark = also(" || if(edges.cluster = '', '', '@' || edges.cluster)");
  const billed = (category: string) => `sum(if(category = '${category}', bytes, 0))`;
  const podsOf = (s: 'a' | 'b') => `coalesce(array_agg(DISTINCT ${s}_pod) FILTER (WHERE t > 0), ARRAY[''])`;
  const distinct = (column: string) => `cardinality(array_remove(array_distinct(flatten(array_agg(${column}))), ''))`;
  const texts = (...values: string[]) => values.map((v) => `coalesce(CAST(${v} AS varchar), '')`).join(', ');
  // One chain of steps: Athena would run a step again for every place that reads it.
  return `WITH once AS (SELECT bucket, metric, category, edge_hash, max(value) v,
  ${eachField((s, short, column) => `max(coalesce(${s}_${column}, '')) ${s}_${short}`)}${also(`, coalesce(min(${clusterOf}), '') cluster`)}
  FROM ${ARCHIVE_TABLE} WHERE ${rows}${scopeOf(ns)} GROUP BY ${flowKey(clusters)}),
edges AS (SELECT ${DAY} day, category, edge_hash${also(', cluster')}, ${sums(['bytes', 'r', 't'])},
  array_agg(${INDEX}) FILTER (WHERE metric = 'TIMEOUTS' AND v > 0) tb,
  min(${INDEX}) FILTER (WHERE metric = 'RETRANSMISSIONS' AND v > 0) r1,
  max(${INDEX}) FILTER (WHERE metric = 'RETRANSMISSIONS' AND v > 0) r2,
  ${eachField((s, short) => `max(${s}_${short}) ${s}_${short}`)}
  FROM once GROUP BY 1, 2, 3${also(', 4')}),
services AS (SELECT ${also('cluster, ')}ns, pod, min(svc) svc
  FROM (SELECT DISTINCT ${also(`coalesce(${clusterOf}, '') cluster, `)}a_pod_namespace, a_pod_name, a_service_name, b_pod_namespace, b_pod_name, b_service_name
    FROM ${ARCHIVE_TABLE} WHERE ${rows} AND (a_service_name <> '' OR b_service_name <> ''))
  CROSS JOIN UNNEST(ARRAY[a_pod_namespace, b_pod_namespace], ARRAY[a_pod_name, b_pod_name],
    ARRAY[a_service_name, b_service_name]) AS u (ns, pod, svc)
  WHERE pod <> '' AND svc <> '' GROUP BY 1, 2${also(', 3')}),
named AS (SELECT day, category, bytes, r, t, tb, r1, r2, a_pod, b_pod, a_ip, b_ip, ${also('edges.cluster, ')}${end('a', mark)} a, ${end('b', mark)} b
  FROM edges LEFT JOIN services a_known ON ${also('a_known.cluster = edges.cluster AND ')}a_known.ns = a_ns AND a_known.pod = a_pod
  LEFT JOIN services b_known ON ${also('b_known.cluster = edges.cluster AND ')}b_known.ns = b_ns AND b_known.pod = b_pod),
days AS (SELECT least(a, b) x, greatest(a, b) y, day, sum(bytes) bytes, sum(r) r, sum(t) t,
  ${billed('INTER_AZ')} az, ${billed('INTER_VPC')} vpc, ${billed('INTER_REGION')} region,
  array_distinct(flatten(array_agg(coalesce(tb, ARRAY[])))) tb, min(r1) r1, max(r2) r2,
  array_agg(DISTINCT CASE WHEN a LIKE 'x:%' THEN a_ip WHEN b LIKE 'x:%' THEN b_ip ELSE '' END) ips,
  array_union(${podsOf('a')}, ${podsOf('b')}) pods${also(', array_agg(DISTINCT cluster) clusters')}
  FROM named GROUP BY 1, 2, 3)
SELECT x, y, sum(bytes) bytes, sum(r) retransmissions, sum(t) timeouts,
  sum(az) inter_az, sum(vpc) inter_vpc, sum(region) inter_region,
  ${distinct('ips')} addresses, ${distinct('pods')} pods,
  coalesce(array_join(array_agg(concat_ws('|', day, ${texts('bytes', 'r', 't', 'cardinality(tb)', 'array_min(tb)', 'array_max(tb)', 'r1', 'r2')})
    ORDER BY day) FILTER (WHERE r >= ${MIN_EVENTS} OR t >= ${MIN_EVENTS}), ';'), '') days${also(",\n  array_join(array_sort(array_distinct(flatten(array_agg(clusters)))), ',') clusters")}
FROM days GROUP BY 1, 2`;
}
