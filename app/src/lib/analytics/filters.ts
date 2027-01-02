// Global analytics-hub filter primitives (pure — no React/browser deps).
// Every hub widget consumes AnalyticsFilters; 'all' is the no-filter sentinel.
import type { FlowEdge, MetricName } from '../types';

// 7d is served by hour-grain HFLOW rollups + a live 5-min tail (ADR-009), a few
// queries at a time because decoding the rows is what takes the CPU (ddb.ts).
export type TimeRange = '15m' | '1h' | '3h' | '24h' | '7d';

export interface AnalyticsFilters {
  range: TimeRange;
  cluster: string;
  namespace: string;
  category: string;
  metric: MetricName;
}

/** Shared by the five analytics pages. Page-specific controls stay on their own page. */
export const SHARED_KEYS = ['range', 'cluster', 'namespace', 'category'] as const;
export type SharedFilters = Pick<AnalyticsFilters, (typeof SHARED_KEYS)[number]>;

export const TIME_RANGES: TimeRange[] = ['15m', '1h', '3h', '24h', '7d'];

export const METRIC_NAMES: MetricName[] = [
  'DATA_TRANSFERRED',
  'RETRANSMISSIONS',
  'TIMEOUTS',
  'ROUND_TRIP_TIME',
];

export const DEFAULT_FILTERS: AnalyticsFilters = {
  range: '1h',
  cluster: 'all',
  namespace: 'all',
  category: 'all',
  metric: 'DATA_TRANSFERRED',
};

/** Number of 5-minute buckets covering the selected range. */
export function rangeToBuckets(range: TimeRange): number {
  switch (range) {
    case '15m':
      return 3;
    case '1h':
      return 12;
    case '3h':
      return 36;
    case '24h':
      return 288;
    case '7d':
      return 2016;
  }
}

/**
 * Windows over this many 5-min buckets (3h) are read and charted at hour grain.
 * Lives here, not in ddb.ts, so browser code can use it without the AWS SDK.
 */
export const GRAIN_SWITCH_BUCKETS = 36;

/** Widest flows window a lens route will fetch: 7 days (hour-grain via rollups over 36 buckets). */
export const MAX_BUCKETS = 2016;
const DEFAULT_BUCKETS = 12;

function bucketsFrom(url: URL): number {
  const raw = Number(url.searchParams.get('buckets'));
  // Guard is `>= 1`, NOT `> 0`: a fractional 0<raw<1 (e.g. ?buckets=0.5) would
  // otherwise floor to 0 and getFlowsWindow(0) returns an empty window.
  return Number.isFinite(raw) && raw >= 1
    ? Math.max(1, Math.min(Math.floor(raw), MAX_BUCKETS))
    : DEFAULT_BUCKETS;
}

/** The thresholds of the settings, as the routes that judge targets read them. */
export const thresholdQuery = (s: { retransThreshold: number; timeoutThreshold: number; anomalySigma: number }) =>
  `retrans=${s.retransThreshold}&timeout=${s.timeoutThreshold}&sigma=${s.anomalySigma}`;

/** Positive-finite query number; anything else falls back to the lens default. */
export function positiveParam(url: URL, name: string, fallback: number): number {
  const raw = Number(url.searchParams.get(name));
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

/**
 * Parse `?buckets=` for the /api/analytics/* flow routes: valid values are
 * floored and clamped to [1, 2016]; missing/NaN/<1 falls back to 12 (1h).
 */
export function parseBuckets(req: Request): number {
  return bucketsFrom(new URL(req.url));
}

/**
 * One-pass query parse shared by all /api/analytics/* flow routes:
 * buckets (see parseBuckets) plus the raw namespace/category values that feed
 * applyFlowFilters (null when absent — applyFlowFilters treats that as no-op).
 */
export function parseLensParams(req: Request): {
  buckets: number;
  cluster: string | null;
  namespace: string | null;
  category: string | null;
} {
  const url = new URL(req.url);
  return {
    buckets: bucketsFrom(url),
    cluster: url.searchParams.get('cluster'),
    namespace: url.searchParams.get('namespace'),
    category: url.searchParams.get('category'),
  };
}

/**
 * Filter a flows window by optional namespace/category before a lens runs.
 * Missing/'all' values are no-ops; namespace matches EITHER endpoint's
 * podNamespace (a flow touching the namespace belongs to it).
 * Used by all /api/analytics/* flow routes so every lens filters consistently.
 */
export function applyFlowFilters(
  flows: FlowEdge[],
  opts: { namespace?: string | null; category?: string | null },
): FlowEdge[] {
  let out = flows;
  if (opts.category && opts.category !== 'all') {
    out = out.filter((f) => f.category === opts.category);
  }
  if (opts.namespace && opts.namespace !== 'all') {
    out = out.filter(
      (f) => f.a.podNamespace === opts.namespace || f.b.podNamespace === opts.namespace,
    );
  }
  return out;
}

/** Number of time parts (distinct buckets) that a window holds. */
const partsIn = (flows: FlowEdge[]): number => new Set(flows.map((f) => f.bucket)).size;

/**
 * Whether a window pair of `buckets` 5-minute buckets can be compared: a window
 * with missing parts (collection gap, outage, short retention) reports spikes,
 * drops and silences that did not happen. Both windows need 0.8 of their parts.
 * Up to GRAIN_SWITCH_BUCKETS the current window may also lack one bucket at any
 * length: the newest one is still being collected for the first minutes of every
 * cycle, which in a short window is more than 0.2 of it. Over that the parts are
 * closed hours, so there is no such allowance.
 */
export function enoughParts(current: number, prior: number, buckets: number): boolean {
  const hourly = buckets > GRAIN_SWITCH_BUCKETS;
  const expected = hourly ? Math.round(buckets / 12) : buckets;
  const needed = hourly ? 0.8 : Math.min(0.8, (expected - 1) / expected);
  return current > 0 && current / expected >= needed && prior / expected >= 0.8;
}

/** The same for the windows themselves. Pass them unfiltered: a quiet namespace is not a gap. */
export const comparable = (pair: { current: FlowEdge[]; prior: FlowEdge[] }, buckets: number): boolean =>
  enoughParts(partsIn(pair.current), partsIn(pair.prior), buckets);

/** `&cluster=…`, or nothing for all clusters. */
export const clusterQuery = (cluster: string): string => (cluster === 'all' ? '' : `&cluster=${encodeURIComponent(cluster)}`);

/** Query string for /api/analytics/* lens routes derived from the hub filters. */
export function lensQuery(filters: AnalyticsFilters): string {
  let qs = `?buckets=${rangeToBuckets(filters.range)}${clusterQuery(filters.cluster)}`;
  if (filters.namespace !== 'all') qs += `&namespace=${encodeURIComponent(filters.namespace)}`;
  if (filters.category !== 'all') qs += `&category=${encodeURIComponent(filters.category)}`;
  return qs;
}

/** Coerce an unknown record (URL query, sessionStorage JSON) into AnalyticsFilters,
 *  falling back to DEFAULT_FILTERS per field for missing/invalid values. */
export function parseFilters(input: unknown): AnalyticsFilters {
  const rec = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v : undefined);
  return {
    range: TIME_RANGES.includes(rec.range as TimeRange)
      ? (rec.range as TimeRange)
      : DEFAULT_FILTERS.range,
    cluster: str(rec.cluster) ?? DEFAULT_FILTERS.cluster,
    namespace: str(rec.namespace) ?? DEFAULT_FILTERS.namespace,
    category: str(rec.category) ?? DEFAULT_FILTERS.category,
    metric: METRIC_NAMES.includes(rec.metric as MetricName)
      ? (rec.metric as MetricName)
      : DEFAULT_FILTERS.metric,
  };
}
