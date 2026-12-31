// Latency analytics lens (spec §6.3). Pure functions, no I/O.
// Consumed by /api/analytics/latency — the route exposes these shapes as JSON verbatim.
// Only ROUND_TRIP_TIME flows carry RTT and RTT is sparse: every function tolerates
// empty/absent samples (zeros / empty arrays, never throws).
import type { FlowEdge } from '../types';
import { edgeKey, entityKey, percentile, type Series } from './aggregate';

// `min` is included for AWS console parity (§15.4): Round-trip time tile = Minimum (best-case latency).
export interface LatencyStats { p50: number; p90: number; p95: number; p99: number; min: number; max: number; count: number; }
export interface SlowPath { key: string; label: string; rtt: number; edgeHash: string; }
export interface TailPath { key: string; label: string; edgeHash: string;
  p50: number; p95: number; jitter: number; count: number; }
export interface RttHeatmapCell { day: number; hour: number; value: number; count: number; }
export interface RttBin { bucketMs: number; count: number; }
export interface LatencyLensResult {
  overall: LatencyStats;
  intra: LatencyStats;
  inter: LatencyStats;
  slowest: SlowPath[];
  slowestTail: TailPath[];
  trend: Series;
  distribution: RttBin[];
  hourHeatmap: RttHeatmapCell[];
}

const ZERO_STATS: LatencyStats = { p50: 0, p90: 0, p95: 0, p99: 0, min: 0, max: 0, count: 0 };

/** RTT sample values (ms) — only ROUND_TRIP_TIME flows carry RTT. */
function rttValues(flows: FlowEdge[]): number[] {
  const values: number[] = [];
  for (const f of flows) if (f.metric === 'ROUND_TRIP_TIME') values.push(f.value);
  return values;
}

/** Nearest-rank p50/p90/p95/p99 + min/max/count over RTT samples; empty → all zeros. Input not mutated. */
export function percentilesOf(rttValues: number[]): LatencyStats {
  if (rttValues.length === 0) return { ...ZERO_STATS };
  const sorted = [...rttValues].sort((a, b) => a - b);
  return {
    p50: percentile(sorted, 50),
    p90: percentile(sorted, 90),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    min: sorted[0],
    max: sorted[sorted.length - 1],
    count: sorted.length,
  };
}

/** RTT stats split by destination category: INTRA_AZ vs INTER_AZ (other categories ignored). */
export function intraVsInter(flows: FlowEdge[]): { intra: LatencyStats; inter: LatencyStats } {
  const intra: number[] = [];
  const inter: number[] = [];
  for (const f of flows) {
    if (f.metric !== 'ROUND_TRIP_TIME') continue;
    if (f.category === 'INTRA_AZ') intra.push(f.value);
    else if (f.category === 'INTER_AZ') inter.push(f.value);
  }
  return { intra: percentilesOf(intra), inter: percentilesOf(inter) };
}

/** Directional edge label at service granularity (single entity when a and b collapse). */
function pathLabel(f: FlowEdge): string {
  const a = entityKey(f.a, 'service');
  const b = entityKey(f.b, 'service');
  return a === b ? a : `${a} → ${b}`;
}

/** Top-n slowest edges: mean RTT per edge, desc by rtt (key ties broken lexically). */
export function slowestPaths(flows: FlowEdge[], n = 20): SlowPath[] {
  const byEdge = new Map<string, { label: string; edgeHash: string; sum: number; count: number }>();
  for (const f of flows) {
    if (f.metric !== 'ROUND_TRIP_TIME') continue;
    const key = edgeKey(f);
    let slot = byEdge.get(key);
    if (!slot) { slot = { label: pathLabel(f), edgeHash: f.edgeHash, sum: 0, count: 0 }; byEdge.set(key, slot); }
    slot.sum += f.value;
    slot.count += 1;
  }
  const paths: SlowPath[] = [...byEdge.entries()].map(([key, s]) => ({
    key, label: s.label, rtt: s.sum / s.count, edgeHash: s.edgeHash,
  }));
  paths.sort((x, y) => y.rtt - x.rtt || x.key.localeCompare(y.key));
  return paths.slice(0, n);
}

/**
 * Top-n edges by tail latency: per-edge p95 desc (ties: jitter desc, then key).
 * Jitter = p95 - p50 — spread between typical and tail RTT on the same path.
 */
export function slowestByTail(flows: FlowEdge[], n = 20): TailPath[] {
  const byEdge = new Map<string, { label: string; edgeHash: string; vals: number[] }>();
  for (const f of flows) {
    if (f.metric !== 'ROUND_TRIP_TIME') continue;
    const key = edgeKey(f);
    const e = byEdge.get(key) ?? { label: pathLabel(f), edgeHash: f.edgeHash, vals: [] };
    e.vals.push(f.value);
    byEdge.set(key, e);
  }
  const paths: TailPath[] = [...byEdge.entries()].map(([key, e]) => {
    const s = percentilesOf(e.vals);
    return { key, label: e.label, edgeHash: e.edgeHash, p50: s.p50, p95: s.p95, jitter: s.p95 - s.p50, count: s.count };
  });
  paths.sort((x, y) => y.p95 - x.p95 || y.jitter - x.jitter || x.key.localeCompare(y.key));
  return paths.slice(0, n);
}

/** Mean RTT per time bucket, ascending by bucket ts; no RTT → empty 'rtt' series. */
export function rttTrend(flows: FlowEdge[]): Series {
  const byBucket = new Map<string, { sum: number; count: number }>();
  for (const f of flows) {
    if (f.metric !== 'ROUND_TRIP_TIME') continue;
    let slot = byBucket.get(f.bucket);
    if (!slot) { slot = { sum: 0, count: 0 }; byBucket.set(f.bucket, slot); }
    slot.sum += f.value;
    slot.count += 1;
  }
  const points = [...byBucket.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([t, s]) => ({ t, v: s.sum / s.count }));
  return { label: 'rtt', points };
}

/**
 * Mean RTT per (day-of-week, hour-of-day) cell from the bucket ISO timestamp (UTC:
 * buckets are collector-emitted `...Z` instants). day 0=Sunday..6=Saturday, hour 0-23.
 * Unparseable buckets are skipped; only observed cells are returned (sorted day, hour).
 */
export function rttByHourHeatmap(flows: FlowEdge[]): RttHeatmapCell[] {
  const cells = new Map<number, { sum: number; count: number }>(); // key = day*24 + hour
  for (const f of flows) {
    if (f.metric !== 'ROUND_TRIP_TIME') continue;
    const ts = new Date(f.bucket);
    if (Number.isNaN(ts.getTime())) continue;
    const key = ts.getUTCDay() * 24 + ts.getUTCHours();
    let slot = cells.get(key);
    if (!slot) { slot = { sum: 0, count: 0 }; cells.set(key, slot); }
    slot.sum += f.value;
    slot.count += 1;
  }
  return [...cells.entries()]
    .sort(([a], [b]) => a - b)
    .map(([key, s]) => ({
      day: Math.floor(key / 24), hour: key % 24, value: s.sum / s.count, count: s.count,
    }));
}

/** Smallest "nice" bin width (1·2·5 × 10^k) giving at most `targetBins` bins over [0, max]. */
function niceBinWidth(max: number, targetBins: number): number {
  const raw = Math.max(max / targetBins, 1e-9); // max=0 guard → single 0 bin
  const pow = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5]) if (m * pow >= raw) return m * pow;
  return 10 * pow;
}

/**
 * RTT histogram: ~targetBins zero-filled contiguous bins between the observed min and max,
 * `bucketMs` = inclusive lower bound of the bin (bin width is a nice 1·2·5×10^k step).
 * No RTT samples → [].
 */
export function rttDistribution(flows: FlowEdge[], targetBins = 12): RttBin[] {
  const values = rttValues(flows);
  if (values.length === 0) return [];
  let min = values[0];
  let max = values[0];
  for (const v of values) { if (v < min) min = v; if (v > max) max = v; }
  const width = niceBinWidth(max, targetBins);
  const counts = new Map<number, number>();
  for (const v of values) {
    const bucketMs = Math.floor(v / width) * width;
    counts.set(bucketMs, (counts.get(bucketMs) ?? 0) + 1);
  }
  const bins: RttBin[] = [];
  const last = Math.floor(max / width);
  for (let i = Math.floor(min / width); i <= last; i++) {
    const bucketMs = i * width;
    bins.push({ bucketMs, count: counts.get(bucketMs) ?? 0 });
  }
  return bins;
}

/** Spec §6.3 response for /api/analytics/latency. Only ROUND_TRIP_TIME flows contribute. */
export function latencyLens(flows: FlowEdge[]): LatencyLensResult {
  const { intra, inter } = intraVsInter(flows);
  return {
    overall: percentilesOf(rttValues(flows)),
    intra,
    inter,
    slowest: slowestPaths(flows),
    slowestTail: slowestByTail(flows),
    trend: rttTrend(flows),
    distribution: rttDistribution(flows),
    hourHeatmap: rttByHourHeatmap(flows),
  };
}
