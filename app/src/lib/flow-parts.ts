// The parts of the flow windows, kept in memory (ADR-022). A part is one 5-minute bucket or one hour.
// Only the newest parts can still change, so every window and every collection shares the others.
import { countOnce } from './count-once';
import { clusterNamer } from './monitors';
import type { FlowEdge } from './types';

/** The rows of one part: as the monitors reported them, and each flow once with the cluster on its names. */
export interface PartRows { reports: FlowEdge[]; once: FlowEdge[] }

export interface PartWanted {
  grain: 'raw' | 'hourly';
  bucket: string;
  /** The monitors that are read; another list is another part. */
  monitors: string;
  /** false: rows without `traversedConstructs` are enough. */
  paths: boolean;
  /** Read by a window that queues for its queries. A short window never waits for such a read. */
  long: boolean;
  /** The collection the read belongs to. A part that can still change is good for this one only. */
  version: string;
  /** Nothing can change the rows any more, known before they are read. */
  complete: boolean;
}

interface Kept extends PartWanted { rows: Promise<PartRows>; settled: boolean }
interface Store { parts: Map<string, Kept>; values: Map<string, unknown> }

// On globalThis, because Next.js can load this module twice: for the routes and for instrumentation.ts,
// which reads ahead for them.
const shared = globalThis as typeof globalThis & { __nfmFlowParts?: Store };
const store: Store = (shared.__nfmFlowParts ??= { parts: new Map(), values: new Map() });

/** A collection that starts within a bucket ends at most 270 s after it (timeout of the collector). */
const RAW_COMPLETE_MS = 10 * 60_000;
export const isRawComplete = (bucket: string, now: number): boolean => Date.parse(bucket) + RAW_COMPLETE_MS <= now;

// The longest windows: two times 3 hours of 5-minute parts, two times 7 days of hours, and what they lag behind.
const KEEP_MS = { raw: 7 * 3_600_000, hourly: (2 * 168 + 4) * 3_600_000 };

const keyOf = (w: Pick<PartWanted, 'grain' | 'bucket' | 'monitors'>, paths: boolean) =>
  `${w.grain}|${w.bucket}|${w.monitors}|${paths ? 'whole' : 'short'}`;

function find(w: PartWanted): Kept | undefined {
  for (const paths of w.paths ? [true] : [true, false]) {
    const kept = store.parts.get(keyOf(w, paths));
    if (kept && (kept.complete || kept.version === w.version) && (kept.settled || w.long || !kept.long)) return kept;
  }
  return undefined;
}

/** True when these rows are in memory, and for good when nothing can change them any more. */
export const isKept = (w: PartWanted): boolean => find(w)?.settled === true;
export const isKeptForGood = (w: PartWanted): boolean => find(w)?.complete === true;

/** The rows of a part, from memory or by `read`. A failed read is not kept. */
export function partRows(w: PartWanted, read: () => Promise<FlowEdge[]>): Promise<PartRows> {
  const hit = find(w);
  if (hit) return hit.rows;
  const kept: Kept = { ...w, settled: false, rows: read().then((flows) => {
    const reports = flows.map(slim);
    // Per part, not over the whole window: 7 days in one go would hold up other requests.
    return { reports, once: countOnce(reports, clusterNamer(process.env.MONITORS)) };
  }) };
  const key = keyOf(w, w.paths);
  store.parts.set(key, kept);
  kept.rows.then(() => {
    kept.settled = true;
    if (w.paths && store.parts.get(keyOf(w, false))?.settled) store.parts.delete(keyOf(w, false));
  }, () => { if (store.parts.get(key) === kept) store.parts.delete(key); });
  return kept.rows;
}

/** Drops the parts that no window can ask for any more. */
export function dropOldParts(now: number): void {
  for (const [key, { grain, bucket }] of store.parts) {
    if (Date.parse(bucket) + KEEP_MS[grain] < now) store.parts.delete(key);
  }
}

// The same pods, addresses and paths come back in every part: 140,000 rows of 3 days had 1,129 different ones.
// One object for all of them halves the memory. Lenses only read rows, so sharing is safe.
const MAX_VALUES = 50_000; // names of pods come and go; starting again only costs some sharing
function same<T>(value: T): T {
  if (value === undefined || value === null) return value;
  const key = typeof value === 'string' ? value : JSON.stringify(value);
  const known = store.values.get(key);
  if (known !== undefined && typeof known === typeof value) return known as T;
  if (store.values.size >= MAX_VALUES) store.values.clear();
  store.values.set(key, value);
  return value;
}

/** The fields of a flow with shared values, without the keys of the table. */
const slim = (f: FlowEdge): FlowEdge => ({
  edgeHash: same(f.edgeHash), monitor: same(f.monitor), metric: same(f.metric), category: same(f.category),
  bucket: same(f.bucket), value: f.value, unit: same(f.unit), a: same(f.a), b: same(f.b),
  snatIp: same(f.snatIp), dnatIp: same(f.dnatIp), targetPort: f.targetPort,
  traversedConstructs: same(f.traversedConstructs) });

/** Number of parts in memory, for tests and the log. */
export const keptParts = (): number => store.parts.size;

export function resetFlowParts(): void {
  store.parts.clear();
  store.values.clear();
}
