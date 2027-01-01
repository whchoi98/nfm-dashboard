import { Agent as HttpsAgent } from 'node:https';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { clusterMonitorsFirst, countOnce, knownClusters } from './count-once';
import { listMonitorNames } from './cw-metrics';
import { GRAIN_SWITCH_BUCKETS, MAX_BUCKETS } from './analytics/filters';
import { dropOldParts, isKept, isKeptForGood, isRawComplete, partRows, type PartRows, type PartWanted } from './flow-parts';
import { clusterNamer, parseMonitorConfig } from './monitors';
import type { CollectionStatus, Coverage, CycleStats, DnsAggregate, FlowEdge, TopologySnapshot,
  WiResult } from './types';

const REGION = process.env.AWS_REGION ?? 'ap-northeast-2';
const TABLE_FLOWS = process.env.TABLE_FLOWS ?? 'nfm-dashboard-flows';
const TABLE_META = process.env.TABLE_META ?? 'nfm-dashboard-meta';

// One window/pair fetch peaks at BUCKET_QUERY_CONCURRENCY x monitors (~200 in
// flight) and two differently-keyed fetches can overlap (~400); the SDK's
// default 50-socket agent queues the excess, which stalls every route on the
// box and retains queued request state in memory (seen live as @smithy
// socket-capacity warnings preceding a task OOM). In-flight concurrency stays
// bounded by mapPool, so the extra capacity is free until demanded.
export const ddbSocketAgent = new HttpsAgent({ keepAlive: true, maxSockets: 512 });

// An answer takes well under a second. Without a limit, a query that never gets one would hold every
// window that shares its part (flow-parts.ts) until the pod restarts. The SDK tries three times.
export const ddbRequests = { httpsAgent: ddbSocketAgent, requestTimeout: 15_000, throwOnRequestTimeout: true };

let client: DynamoDBDocumentClient | undefined;
function ddb(): DynamoDBDocumentClient {
  return (client ??= DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION,
    requestHandler: ddbRequests }),
    { marshallOptions: { removeUndefinedValues: true } }));
}

/**
 * n most-recent 5-minute grid buckets as ISO strings, newest first.
 * MUST match the collector bucket formula exactly:
 * new Date(Math.floor(t/300000)*300000).toISOString().replace(/\.\d+Z/,'Z')
 */
export function recentBuckets(n: number, now = Date.now()): string[] {
  return Array.from({ length: n }, (_, i) =>
    new Date(Math.floor(now / 300000) * 300000 - i * 300000).toISOString().replace(/\.\d+Z/, 'Z'));
}

export type WindowPart = { grain: 'raw' | 'hourly'; bucket: string };
export interface WindowPlan { parts: WindowPart[]; buckets: string[]; windowSeconds: number }

// Requests over 3h read hour-grain HFLOW rollups (closed hours) plus the open
// hour's 5-min buckets as a live tail; smaller requests stay raw (unchanged).
export { GRAIN_SWITCH_BUCKETS };
const HOUR_MS = 3_600_000;
const isoNoMs = (t: number) => new Date(t).toISOString().replace(/\.\d+Z/, 'Z');

/** Closed-hour keys newest-first: [openHourStart - 1h, …, openHourStart - H h]. */
function closedHourBuckets(hoursBack: number, openHourStartMs: number): string[] {
  return Array.from({ length: hoursBack },
    (_, i) => isoNoMs(openHourStartMs - (i + 1) * HOUR_MS));
}

export function windowPlan(n: number, now = Date.now()): WindowPlan {
  if (n <= GRAIN_SWITCH_BUCKETS) {
    const buckets = recentBuckets(n, now);
    return { parts: buckets.map(b => ({ grain: 'raw' as const, bucket: b })),
      buckets, windowSeconds: n * 300 };
  }
  const H = Math.round(n / 12);
  const openHourStart = Math.floor(now / HOUR_MS) * HOUR_MS;
  const tailCount = Math.floor((Math.floor(now / 300_000) * 300_000 - openHourStart) / 300_000) + 1;
  // The newest CLOSED hour is ALWAYS read at raw 5-min grain: its HFLOW row
  // lands ~5-15 min after the hour closes (collector rollup lag), so reading
  // it hourly would drop that hour from every >3h view once per hour (the
  // sawtooth). Its raw rows exist immediately and the 7d raw TTL covers it.
  const tail = recentBuckets(tailCount + 12, now);
  const hours = closedHourBuckets(H - 1, openHourStart - HOUR_MS);
  const parts: WindowPart[] = [
    ...tail.map(b => ({ grain: 'raw' as const, bucket: b })),
    ...hours.map(b => ({ grain: 'hourly' as const, bucket: b }))];
  return { parts, buckets: parts.map(p => p.bucket),
    // (H-1)*3600 + (tailCount+12)*300 === H*3600 + tailCount*300 — unchanged in total.
    windowSeconds: (H - 1) * 3600 + (tailCount + 12) * 300 };
}

/**
 * Pair plan: 2H CLOSED hours split symmetrically H/H — no tail on either half.
 * An asymmetric tail would bias every window-over-window delta (movers,
 * anomalies) toward the current window; the pair path trades <=1h of
 * freshness for symmetry (spec 2026-07-15-hourly-rollups). Both halves start
 * at the SECOND newest closed hour — the newest one may not be rolled up yet
 * (collector lag), and a mixed-grain half would break symmetry.
 */
export function windowPairPlan(n: number, now = Date.now()):
    { current: WindowPart[]; prior: WindowPart[]; windowSeconds: number } {
  if (n <= GRAIN_SWITCH_BUCKETS) {
    const buckets = recentBuckets(2 * n, now);
    const part = (b: string): WindowPart => ({ grain: 'raw', bucket: b });
    return { current: buckets.slice(0, n).map(part), prior: buckets.slice(n).map(part),
      windowSeconds: n * 300 };
  }
  const H = Math.round(n / 12);
  const openHourStart = Math.floor(now / HOUR_MS) * HOUR_MS;
  const hours = closedHourBuckets(2 * H, openHourStart - HOUR_MS);
  const part = (b: string): WindowPart => ({ grain: 'hourly', bucket: b });
  return { current: hours.slice(0, H).map(part), prior: hours.slice(H).map(part),
    windowSeconds: H * 3600 };
}

/** NFM reports port 0 where it does not know the port. */
function withKnownPort<F extends { targetPort?: number }>(rows: F[]): F[] {
  for (const row of rows) if (row.targetPort === 0) row.targetPort = undefined;
  return rows;
}

export async function getTopology(): Promise<TopologySnapshot | null> {
  const res = await ddb().send(new GetCommand({ TableName: TABLE_META,
    Key: { pk: 'TOPO#latest', sk: 'snapshot' } }));
  const topology = res.Item?.topology as TopologySnapshot | undefined;
  return topology ? { ...topology, edges: withKnownPort(topology.edges) } : null;
}

export async function getCollectionStatus(): Promise<CollectionStatus | null> {
  const res = await ddb().send(new GetCommand({ TableName: TABLE_META,
    Key: { pk: 'STATUS#collect', sk: 'latest' } }));
  if (!res.Item) return null;
  return { cycleTs: res.Item.cycleTs, stats: res.Item.stats } as CollectionStatus;
}

/**
 * Last n collection cycles from the STATUS#collect history rows the collector
 * writes per cycle (sk = cycleTs, 7-day TTL). The partition also holds the
 * 'latest' pointer row, which sorts after every ISO timestamp ('l' > '2') and
 * therefore arrives first in the descending query — hence Limit n+1 and the
 * filter. Returned oldest→newest for left-to-right time sparklines.
 */
export async function getCollectionHistory(n = 24): Promise<CollectionStatus[]> {
  const res = await ddb().send(new QueryCommand({
    TableName: TABLE_META,
    KeyConditionExpression: 'pk = :pk',
    ExpressionAttributeValues: { ':pk': 'STATUS#collect' },
    ScanIndexForward: false,
    Limit: n + 1 }));
  return ((res.Items ?? []) as { sk: string; stats: CycleStats }[])
    .filter((item) => item.sk !== 'latest')
    .slice(0, n)
    .map((item) => ({ cycleTs: item.sk, stats: item.stats }))
    .reverse();
}

export async function getCoverage(): Promise<Coverage | null> {
  const res = await ddb().send(new GetCommand({ TableName: TABLE_META,
    Key: { pk: 'COVERAGE#latest', sk: 'all' } }));
  return (res.Item?.coverage as Coverage | undefined) ?? null;
}

export async function getWorkloadInsights():
    Promise<{ rows: WiResult[]; cycleTs?: string } | null> {
  const res = await ddb().send(new GetCommand({ TableName: TABLE_META,
    Key: { pk: 'WI#latest', sk: 'all' } }));
  if (!res.Item) return null;
  return { rows: (res.Item.rows as WiResult[] | undefined) ?? [], cycleTs: res.Item.cycleTs };
}

/** DNS aggregate precomputed by the collector: of all clusters together, or of one. */
export async function getDns(cluster = 'all'): Promise<DnsAggregate | null> {
  const res = await ddb().send(new GetCommand({ TableName: TABLE_META,
    Key: { pk: 'DNS#latest', sk: cluster } }));
  const dns = res.Item?.dns as DnsAggregate | undefined;
  // The collector keeps the previous aggregate on an empty result, so its own time matters.
  return dns ? { ...dns, cycleTs: res.Item?.cycleTs ?? null } : null;
}

/**
 * Bounded-concurrency map: runs `fn` over `items` with at most `limit` in
 * flight at once, using a small worker pool (no dependency). Every item is
 * processed exactly once; results are returned in input order regardless of
 * completion order. A `limit` >= items.length degenerates to Promise.all-like
 * full parallelism.
 */
export async function mapPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

// Max concurrent per-bucket DynamoDB Queries: a 7d window is 2016 buckets, so
// fanning out unbounded (one Query per bucket) would fire ~2016 concurrent
// requests. This caps the fan-out regardless of window size.
const BUCKET_QUERY_CONCURRENCY = 40;

// Decoding a page of rows takes far more CPU than waiting for it, so a long
// window is CPU-bound. More queries in flight do not finish it sooner: they
// only let more pages arrive in one turn of the event loop, and every other
// request of the pod waits for that turn (7 days with 200 in flight held up
// /login for 8.7 s). Measured on 7 days: 10 in flight 3.8 s and up to 480 ms
// for 20 turns, 4 in flight 4.4 s and 70 ms, 2 in flight 7.3 s. One limit for
// ALL windows over GRAIN_SWITCH_BUCKETS together; shorter windows do not queue
// behind them. On globalThis for the same reason as the parts (flow-parts.ts):
// the read-ahead and the routes can have their own copy of this module.
const LONG_WINDOW_QUERIES = 4;
const shared = globalThis as typeof globalThis & { __nfmLongWindowSlot?: ReturnType<typeof limiter> };
const longWindowSlot = (shared.__nfmLongWindowSlot ??= limiter(LONG_WINDOW_QUERIES));

/** Runs at most `limit` tasks at once; the rest wait in order. */
function limiter(limit: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (task) => {
    if (running < limit) running++;
    else await new Promise<void>((resolve) => { waiting.push(resolve); });
    try {
      return await task();
    } finally {
      const next = waiting.shift(); // hands its slot over, so `running` stays
      if (next) next();
      else running--;
    }
  };
}

export interface WindowOptions {
  /**
   * false: over GRAIN_SWITCH_BUCKETS the rows come without `traversedConstructs`,
   * more than half of a row's size. Shorter windows are always read whole, so
   * that every route shares them.
   */
  paths?: boolean;
  /**
   * Only the flows that the monitor of this cluster reports, with the names as reported. A cluster that is
   * not collected has none. Without it (or 'all') the flows of all monitors, see count-once.ts.
   */
  cluster?: string | null;
}

export interface FlowsWindowOptions extends WindowOptions {
  /**
   * true: a flow comes once per monitor that reports it, for a table per monitor.
   * By default it comes once, because the monitors overlap (count-once.ts).
   */
  everyMonitor?: boolean;
}

// Every field but traversedConstructs; the type makes a new FlowEdge field fail here.
const FIELDS_WITHOUT_PATHS: Record<Exclude<keyof FlowEdge, 'traversedConstructs'>, true> = {
  edgeHash: true, monitor: true, metric: true, category: true, bucket: true, value: true, unit: true,
  a: true, b: true, snatIp: true, dnatIp: true, targetPort: true };
const fieldNames = Object.keys(FIELDS_WITHOUT_PATHS);
const PROJECTION_WITHOUT_PATHS = { // aliases: some of the names are reserved words
  ProjectionExpression: fieldNames.map((_, i) => `#f${i}`).join(','),
  ExpressionAttributeNames: Object.fromEntries(fieldNames.map((name, i) => [`#f${i}`, name])) };

interface PartRead { long: boolean; paths: boolean }
function partRead(n: number, { paths = true }: WindowOptions = {}): PartRead {
  const long = n > GRAIN_SWITCH_BUCKETS;
  return { long, paths: paths || !long };
}
/** The rows that a window is asked for; the read is the same for every cluster. */
function rowsOf({ reports, once }: PartRows, { cluster, everyMonitor }: FlowsWindowOptions = {}): FlowEdge[] {
  if (!cluster || cluster === 'all') return everyMonitor ? reports : once;
  const own = new Set(parseMonitorConfig(process.env.MONITORS).filter((m) => m.cluster === cluster).map((m) => m.name));
  const rows = reports.filter((f) => own.has(f.monitor));
  return everyMonitor || own.size < 2 ? rows : countOnce(rows);
}
const joined = (parts: PartRows[]): PartRows =>
  ({ reports: parts.flatMap((p) => p.reports), once: parts.flatMap((p) => p.once) });
/** The windows of one question, a name with the cluster that any of them knows (only with several clusters). */
function named(...windows: PartRows[]): PartRows[] {
  if (!clusterNamer(process.env.MONITORS)) return windows;
  const once = knownClusters(windows.map((w) => w.once));
  return windows.map((w, i) => ({ ...w, once: once[i] }));
}
const cacheSuffix = (read: PartRead) => (read.paths ? '' : ':nopaths');

const wantedPart = (p: WindowPart, read: PartRead, monitors: string[], version: string, complete = false): PartWanted =>
  ({ ...p, ...read, monitors: monitors.join(','), version, complete });

/** The rows of the parts, read only where they are not in memory yet (flow-parts.ts). */
async function fetchParts(parts: WindowPart[], read: PartRead): Promise<PartRows[]> {
  const [monitors, version] = await Promise.all([monitorNames(), flowsVersion()]);
  dropOldParts(Date.now());
  const wanted = (p: WindowPart, complete: boolean) => wantedPart(p, read, monitors, version, complete);
  const open = parts.some((p) => p.grain === 'hourly' && !isKeptForGood(wanted(p, false)));
  // Asked before the rows are read: a mark that comes later says nothing about them.
  const hours = open ? await completeHours(version) : undefined;
  return mapPool(parts, BUCKET_QUERY_CONCURRENCY, (p) => {
    const complete = p.grain === 'raw' ? isRawComplete(p.bucket, Date.now()) : hours?.has(p.bucket) ?? false;
    // Kept for good, so nothing may be missing: the mark of an hour can be readable before its last rows.
    const consistent = complete && p.grain === 'hourly';
    return partRows(wanted(p, complete), () => queryPart(p, monitors, read, consistent));
  });
}

// The collector marks an hour after its last row (HROLL#done). Until then rows can be missing.
let hoursMemo: { version: string; hours: Promise<Set<string>> } | undefined;
function completeHours(version: string): Promise<Set<string>> {
  if (hoursMemo?.version === version) return hoursMemo.hours;
  const hours = queryAll<{ sk: string }>({ TableName: TABLE_META, KeyConditionExpression: 'pk = :pk',
    ExpressionAttributeValues: { ':pk': 'HROLL#done' }, ProjectionExpression: 'sk' })
    .then((marks) => new Set(marks.map((m) => m.sk)), (e) => {
      // No mark, no hour that counts as complete: the next collection reads them again.
      console.warn('[flows] marks of the complete hours', e instanceof Error ? e.message : e);
      return new Set<string>();
    });
  hoursMemo = { version, hours };
  return hours;
}

// ── Flows cache versioning ────────────────────────────────────────────────
// Collector data only changes when a cycle is written (~5 min), so cached
// windows / lens outputs stay valid while BOTH hold:
//  (1) the collector hasn't written a new cycle — probed via STATUS#collect
//      latest.cycleTs, memoized CYCLE_MEMO_MS so the probe adds ~zero DDB
//      load and fresh data appears within that memo window; and
//  (2) the 5-min grid hasn't rolled — recentBuckets() shifts at each boundary,
//      so a cached window's bucket list goes stale there even if the collector
//      is down (frozen cycleTs).
// If the probe fails it degrades to boundary-only versioning ('nocycle')
// instead of failing the request.
const CYCLE_MEMO_MS = 15_000;
let cycleMemo: { p: Promise<string>; at: number } | undefined;
let lastCycleId = 'nocycle';
function latestCycleId(): Promise<string> {
  if (cycleMemo && Date.now() - cycleMemo.at < CYCLE_MEMO_MS) return cycleMemo.p;
  cycleMemo = {
    // Probe failures are sticky on the last known cycle: a transient blip
    // (likeliest under DDB load) must not flip the version back and forth and
    // flush every cached window twice.
    p: getCollectionStatus().then(
      (s) => (lastCycleId = s?.cycleTs ?? lastCycleId),
      () => lastCycleId,
    ),
    at: Date.now(),
  };
  return cycleMemo.p;
}

/** A collector further behind than this (15 minutes) is late: the window follows the clock again and shows the gap. */
const MAX_LAG_BUCKETS = 3;

/**
 * The time a window ends at. From a 5-min boundary until its collection has finished (about 2 minutes)
 * the newest bucket is empty or half written. With it, every service seemed to fall by 8 % against
 * the hour before, and by 33 % over 15 minutes. So a window ends with the last finished collection.
 */
export async function windowEnd(): Promise<number> {
  const now = Date.now();
  const collected = Date.parse(await latestCycleId()); // NaN when no cycle is known
  const lag = Math.floor(now / 300_000) - Math.floor(collected / 300_000);
  return lag > 0 && lag <= MAX_LAG_BUCKETS ? collected : now;
}

async function flowsVersion(): Promise<string> {
  return `${await latestCycleId()}|${Math.floor(Date.now() / 300_000)}`;
}

// In-flight de-dup + versioned cache keyed by fetch shape ('w:12' window,
// 'p:6' pair, 'r:…' route lens output): the analytics routes fire concurrently
// with identical windows (and /alerts, /anomalies, /reports poll the pair
// fetch), so they share one underlying query set / computation. PENDING
// entries are never dropped by sweep or cap — a slow multi-day fetch keeps
// absorbing callers even across a version roll (its data is at most one cycle
// stale); dropping it would re-launch the same full fan-out concurrently, the
// exact pileup behind the 2026-07-14 OOM. Settled stale entries are dropped on
// every access (sweep) AND by an unref'd max-age timer (idle heap release);
// every drop path clears the timer so no closure pins an evicted window's
// arrays. Rejected fetches are evicted immediately — a failure is never cached.
type FlowsCacheEntry = {
  p: Promise<unknown>;
  version: string;
  settled: boolean;
  timer?: ReturnType<typeof setTimeout>;
};
const flowsWindowCache = new Map<string, FlowsCacheEntry>();
const FLOWS_CACHE_MAX_ENTRIES = 200; // route keys include free-form params — bound them
const FLOWS_CACHE_MAX_AGE_MS = 330_000; // > any version lifetime (5-min grid + probe memo)

/** Live entry count, for tests/diagnostics. */
export function flowsCacheSize(): number {
  return flowsWindowCache.size;
}

function dropEntry(key: string, entry: FlowsCacheEntry): void {
  if (entry.timer !== undefined) clearTimeout(entry.timer);
  if (flowsWindowCache.get(key) === entry) flowsWindowCache.delete(key);
}

async function cachedFetch<T>(key: string, fetch: () => Promise<T>): Promise<T> {
  const version = await flowsVersion();
  for (const [k, v] of flowsWindowCache) {
    if (v.settled && v.version !== version) dropEntry(k, v);
  }
  // Survivors are current-version, or pending (joined regardless of version).
  const hit = flowsWindowCache.get(key);
  if (hit) return hit.p as Promise<T>;
  const entry: FlowsCacheEntry = { p: fetch(), version, settled: false };
  flowsWindowCache.set(key, entry);
  for (const k of flowsWindowCache.keys()) { // insertion order → oldest first
    if (flowsWindowCache.size <= FLOWS_CACHE_MAX_ENTRIES) break;
    const v = flowsWindowCache.get(k);
    if (k === key || !v || !v.settled) continue; // never drop the new or a pending entry
    dropEntry(k, v);
  }
  entry.p.then(() => {
    entry.settled = true;
    if (flowsWindowCache.get(key) !== entry) return; // evicted while in flight — no timer
    const timer = setTimeout(() => dropEntry(key, entry), FLOWS_CACHE_MAX_AGE_MS);
    timer.unref?.();
    entry.timer = timer;
  }, () => {
    entry.settled = true;
    dropEntry(key, entry);
  });
  return entry.p as Promise<T>;
}

/**
 * Versioned cache for a computed route/lens result — same validity as the
 * flow windows it derives from (collector cycle + 5-min grid). ONLY for
 * results that are pure functions of flow data + request params (no CloudWatch
 * alarms/metrics, nothing user-specific — responses are shared across users).
 * `key` must encode every request param the result depends on (lensCacheKey).
 */
export async function cachedLens<T>(key: string, compute: () => Promise<T>): Promise<T> {
  return cachedFetch(`r:${key}`, compute);
}

/**
 * Stable cache key for a lens route: route name + sorted query params,
 * RE-ENCODED via URLSearchParams — joining decoded values by hand would let a
 * value containing '&'/'=' forge a key that collides with a different request
 * (the cache is shared across users).
 */
export function lensCacheKey(route: string, url: string): string {
  const params = [...new URL(url).searchParams.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${route}?${new URLSearchParams(params).toString()}`;
}

/** All flows across the n most-recent 5-min buckets (all monitors), concatenated, each flow once. */
export async function getFlowsWindow(n = 12, options?: FlowsWindowOptions): Promise<FlowEdge[]> {
  const read = partRead(n, options);
  const rows = await cachedFetch(`w:${n}${cacheSuffix(read)}`, async () =>
    named(joined(await fetchParts(windowPlan(n, await windowEnd()).parts, read)))[0]);
  return rowsOf(rows, options);
}

/**
 * True when getFlowsWindow(n) would answer from memory: from a settled entry, or from parts that are all
 * there. Reads nothing of the flows and leaves the cache as it is; only the memoized cycle probe can run.
 */
export async function isFlowsWindowCached(n: number): Promise<boolean> {
  const version = await flowsVersion();
  const read = partRead(n);
  const entry = flowsWindowCache.get(`w:${n}${cacheSuffix(read)}`);
  if (entry?.settled && entry.version === version) return true;
  const monitors = await monitorNames();
  return windowPlan(n, await windowEnd()).parts.every((p) => isKept(wantedPart(p, read, monitors, version)));
}

/**
 * Current + prior flow windows (each flow once) for window-over-window lenses (movers), planned
 * from ONE clock read via windowPairPlan — two separately-clocked plans could
 * overlap/skip a part if a grid boundary rolled between them. n <= 36: the 2n
 * most-recent 5-min buckets split in half; n > 36: 2H closed hours split
 * symmetrically H/H with NO raw tail (an asymmetric tail would bias every
 * window-over-window delta toward the current window). All parts of both
 * halves run through ONE mapPool so the pair shares a single concurrency
 * budget — two per-half pools would double the fan-out ceiling
 * (2 x BUCKET_QUERY_CONCURRENCY x monitors) past the socket pool.
 */
export async function getFlowsWindowPair(
  n: number,
  options?: WindowOptions,
): Promise<{ current: FlowEdge[]; prior: FlowEdge[] }> {
  const read = partRead(n, options);
  const pair = await cachedFetch(`p:${n}${cacheSuffix(read)}`, async () => {
    const plan = windowPairPlan(n, await windowEnd());
    const perPart = await fetchParts([...plan.current, ...plan.prior], read);
    const [current, prior] = named(joined(perPart.slice(0, plan.current.length)), joined(perPart.slice(plan.current.length)));
    return { current, prior };
  });
  return { current: rowsOf(pair.current, options), prior: rowsOf(pair.prior, options) };
}

let readAheadOf: string | undefined;
/**
 * Reads what no window has read yet of the longest ranges: 6 hours of 5-minute parts, then two weeks of
 * hours. One part after the other, the newest first, so that a request never waits for more than one of
 * them. The path comes with the newer week only; no page compares paths with the week before. Returns the
 * number of parts it went through, 0 when it has done this collection already.
 */
export async function readAhead(): Promise<number> {
  const version = await flowsVersion();
  if (version === readAheadOf) return 0;
  const now = await windowEnd();
  const week = new Set(windowPlan(MAX_BUCKETS, now).buckets);
  const plan = [windowPairPlan(GRAIN_SWITCH_BUCKETS, now), windowPairPlan(MAX_BUCKETS, now)]
    .flatMap(({ current, prior }) => [...current, ...prior]);
  for (const part of plan) {
    const paths = part.grain === 'raw' || week.has(part.bucket);
    await fetchParts([part], { long: part.grain === 'hourly', paths });
  }
  readAheadOf = version;
  return plan.length;
}

async function queryAll<T = FlowEdge>(input: ConstructorParameters<typeof QueryCommand>[0]): Promise<T[]> {
  const items: T[] = [];
  let key: Record<string, unknown> | undefined;
  do {
    const res = await ddb().send(new QueryCommand({ ...input, ExclusiveStartKey: key }));
    items.push(...((res.Items ?? []) as T[]));
    key = res.LastEvaluatedKey;
    if (input.Limit && items.length >= input.Limit) break;
  } while (key);
  return items;
}

// Monitor names cache for the no-monitor case (5 min TTL, discovered via CloudWatch ListMetrics
// or the MONITORS env — same `name=cluster` comma format the collector uses).
let monitorCache: { names: string[]; at: number } | undefined;
async function monitorNames(): Promise<string[]> {
  const fromEnv = (process.env.MONITORS ?? '').split(',').filter(Boolean)
    .map(s => s.split('=')[0]).filter(Boolean);
  if (fromEnv.length) return clusterMonitorsFirst(fromEnv);
  if (monitorCache && Date.now() - monitorCache.at < 300000) return monitorCache.names;
  const names = clusterMonitorsFirst(await listMonitorNames());
  monitorCache = { names, at: Date.now() };
  return names;
}

async function queryPart(part: WindowPart, monitors: string[],
    read: PartRead = { long: false, paths: true }, consistent = false): Promise<FlowEdge[]> {
  const prefix = part.grain === 'hourly' ? 'HFLOW' : 'FLOW';
  const query = (m: string) => queryAll({
    TableName: TABLE_FLOWS,
    KeyConditionExpression: 'pk = :pk',
    ExpressionAttributeValues: { ':pk': `${prefix}#${part.bucket}#${m}` },
    ...(consistent ? { ConsistentRead: true } : {}),
    ...(read.paths ? {} : PROJECTION_WITHOUT_PATHS) });
  const results = await Promise.all(monitors.map(m =>
    (read.long ? longWindowSlot(() => query(m)) : query(m))));
  return withKnownPort(results.flat());
}

/** Flows in one 5-min bucket; all monitors when `monitor` is omitted. */
export async function queryFlowsByBucket(bucket: string, monitor?: string): Promise<FlowEdge[]> {
  const monitors = monitor ? [monitor] : await monitorNames();
  return queryPart({ grain: 'raw', bucket }, monitors);
}

/** Flows where the pod is either endpoint (GSI1 = source a, GSI2 = dest b), merged+deduped. */
export async function queryPodFlows(ns: string, pod: string, limit: number): Promise<FlowEdge[]> {
  const podKey = `POD#${ns}/${pod}`;
  const query = (index: 'GSI1' | 'GSI2') => queryAll({
    TableName: TABLE_FLOWS, IndexName: index,
    KeyConditionExpression: `${index === 'GSI1' ? 'gsi1pk' : 'gsi2pk'} = :pk`,
    ExpressionAttributeValues: { ':pk': podKey },
    ScanIndexForward: false, Limit: limit });
  const [a, b] = (await Promise.all([query('GSI1'), query('GSI2')])).map(withKnownPort);
  const seen = new Map<string, FlowEdge>();
  for (const f of [...a, ...b]) {
    const raw = f as FlowEdge & { pk?: string; sk?: string };
    const key = raw.pk && raw.sk ? `${raw.pk}|${raw.sk}`
      : `${f.bucket}|${f.monitor}|${f.metric}|${f.category}|${f.edgeHash}`;
    if (!seen.has(key)) seen.set(key, f);
  }
  return [...seen.values()]
    .sort((x, y) => y.bucket.localeCompare(x.bucket))
    .slice(0, limit);
}

/** Time series of raw flow items for one edge (GSI3), newest first. */
export async function queryEdgeSeries(edgeHash: string, limit: number): Promise<FlowEdge[]> {
  const res = await ddb().send(new QueryCommand({
    TableName: TABLE_FLOWS, IndexName: 'GSI3',
    KeyConditionExpression: 'gsi3pk = :pk',
    ExpressionAttributeValues: { ':pk': `EDGE#${edgeHash}` },
    ScanIndexForward: false, Limit: limit }));
  return withKnownPort((res.Items ?? []) as FlowEdge[]);
}
