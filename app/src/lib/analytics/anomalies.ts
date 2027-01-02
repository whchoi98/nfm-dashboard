// Anomalies lens (Phase 8 Task 5). Pure functions, no I/O.
// Baseline-deviation detection per service entity across two adjacent flow
// windows (getFlowsWindowPair). Two rules:
//  (a) THRESHOLD — current-window retransmission/timeout rate in events per GB
//      (reliability's ratePer normalization) strictly above the configured
//      threshold, from MIN_EVENTS events on → kind 'retrans' | 'timeout';
//  (b) SPIKE — window-over-window jump per entity × metric total.
//
// SPIKE deviation rule (deterministic, documented): the prior window yields a
// SINGLE aggregate per entity × metric (5-min buckets can be sparse or missing,
// so a per-bucket stddev is not robust at lab scale). We therefore use the
// relative-jump form: spike ⇔ prior > 0 AND current > sigma × prior
// AND current − prior ≥ SPIKE_MIN_DELTA[metric] (min-absolute floor —
// tiny baselines pass ×sigma trivially, e.g. 2→8 retransmissions, and were
// flooding the lens with noise; the floor also subsumes the tiny-prior/
// tiny-current case since two small values can never differ by the floor).
// prior = 0 means growth is not measurable (a "new" entity — mirrors movers'
// deltaPct=null handling) and is never flagged. ROUND_TRIP_TIME is excluded
// (window sums of RTT samples are meaningless).
//
// Severity (both rules): 'critical' when the measure exceeds 2× its bar
// (rate > 2×threshold, or current > 2×sigma×prior) and the entity moved
// MIN_JUDGED_BYTES in one of the two windows, 'warn' otherwise (severityOver).
// Ranked by severity, then magnitude (value/baseline) desc, then key/kind.
// Consumed by /api/anomalies — the route exposes {anomalies} as JSON verbatim.
import type { EndpointInfo, FlowEdge, MetricName } from '../types';
import { entitiesOf, judgedRate, severityOver, type Entities } from './aggregate';
import { formatBytes, formatMetricValue, formatNumber, formatRate } from '../format';
import { ratePer } from './reliability';
import { clustersByKey } from './target-groups';

/** Default spike sensitivity (σ) — mirrors DEFAULT_SETTINGS.anomalySigma. */
export const DEFAULT_SIGMA = 3;

/**
 * Minimum ABSOLUTE window-over-window increase (current − prior, inclusive ≥)
 * required for a SPIKE, per metric. Cuts small-baseline noise while keeping
 * large real spikes: bytes must grow by ≥ 50 MB, event counts by ≥ 10 events.
 * Metrics without an entry (none today) have no floor. THRESHOLD anomalies
 * (retrans/timeout rate) are unaffected.
 */
export const SPIKE_MIN_DELTA: Partial<Record<MetricName, number>> = {
  DATA_TRANSFERRED: 50e6, // bytes — 50 MB
  RETRANSMISSIONS: 10, // events
  TIMEOUTS: 10, // events
};

export type AnomalyKind = 'retrans' | 'timeout' | 'spike';
export type AnomalySeverity = 'critical' | 'warn';

export interface Anomaly {
  key: string;
  label: string;
  kind: AnomalyKind;
  metric: MetricName;
  /** Threshold kinds: events/GB rate; spike: current-window metric total. */
  value: number;
  /** Threshold kinds: the configured threshold; spike: prior-window total. */
  baseline: number;
  severity: AnomalySeverity;
  /** Threshold kinds only: what the rate is made of. */
  events?: number;
  bytes?: number;
  /** The clusters that report the target, where AnomalyOpts says the cluster of a monitor. */
  clusters?: string[];
}

/** Threshold kinds carry events/GB rates; spikes carry raw metric totals. */
export function formatAnomalyValue(a: Pick<Anomaly, 'kind' | 'metric'>, v: number): string {
  return a.kind === 'spike' ? formatMetricValue(a.metric, v) : formatRate(v);
}

export type Measured = Pick<Anomaly, 'kind' | 'metric' | 'value' | 'baseline' | 'events' | 'bytes'>;
type T = (key: string, params?: Record<string, string | number>) => string;

/** What was measured, in the reader's language. The threshold is written as it was set, without the unit of the value. */
export function anomalyText(a: Measured, t: T): string {
  const metric = t(`metric.${a.metric}`);
  return a.kind === 'spike'
    ? t('anomalies.text.spike', { metric, factor: formatNumber(a.value / a.baseline) })
    : t('anomalies.text.rate', { metric, value: formatAnomalyValue(a, a.value), threshold: a.baseline });
}

/** How many events in how much traffic: a rate of millions per GB can be a few events in some KB. */
export function eventsText(a: { events?: number; bytes?: number }, t: T): string | null {
  return a.events === undefined || a.bytes === undefined ? null : t('anomalies.text.events', { n: a.events, bytes: formatBytes(a.bytes) });
}

/** The same with the amounts behind it, for a list that shows them nowhere else. */
export function anomalyValuesText(a: Measured, t: T): string {
  if (a.kind !== 'spike') return [anomalyText(a, t), eventsText(a, t)].filter(Boolean).join(', ');
  return t('anomalies.text.spikeValues', {
    metric: t(`metric.${a.metric}`), factor: formatNumber(a.value / a.baseline),
    value: formatAnomalyValue(a, a.value), baseline: formatAnomalyValue(a, a.baseline),
  });
}

export interface AnomalyOpts {
  /** Retransmission threshold, events per GB (strict >). */
  retransThreshold: number;
  /** Timeout threshold, events per GB (strict >). */
  timeoutThreshold: number;
  /** Spike sensitivity: flag when current > sigma × prior. */
  sigma: number;
  /** Names whose two windows must not be compared (comparison.ts); their rates are still judged. */
  skip?: (label: string) => boolean;
  /** The cluster of a monitor (parseMonitorsEnv), to say which clusters a target belongs to. */
  clusterOf?: (monitor: string) => string | undefined;
}

const SPIKE_METRICS: MetricName[] = ['DATA_TRANSFERRED', 'RETRANSMISSIONS', 'TIMEOUTS'];

const SEVERITY_RANK: Record<AnomalySeverity, number> = { critical: 0, warn: 1 };

/** value/baseline ratio used for both severity escalation and ranking. */
function magnitude(a: Anomaly): number {
  return a.value / Math.max(a.baseline, 1e-9);
}

/**
 * Per-entity metric sums at service granularity, attributed to BOTH endpoint
 * entities (same-entity flows counted once) — mirrors movers/reliability.
 */
function sumsByEntity(flows: FlowEdge[], metric: MetricName, { keyOf }: Entities): Map<string, number> {
  const acc = new Map<string, number>();
  for (const f of flows) {
    if (f.metric !== metric) continue;
    for (const key of new Set([keyOf(f.a), keyOf(f.b)])) {
      acc.set(key, (acc.get(key) ?? 0) + f.value);
    }
  }
  return acc;
}

/** Baseline-deviation anomalies over adjacent windows — see module header for the rules. */
export function detectAnomalies(
  current: FlowEdge[],
  prior: FlowEdge[],
  opts: AnomalyOpts,
  entities = entitiesOf(current, prior),
): Anomaly[] {
  const anomalies: Anomaly[] = [];
  const [moved, before] = [current, prior].map((flows) => sumsByEntity(flows, 'DATA_TRANSFERRED', entities));
  const severity = (key: string, value: number, bar: number) =>
    severityOver(value, bar, Math.max(moved.get(key) ?? 0, before.get(key) ?? 0));

  // (a) THRESHOLD — events/GB on the current window (reliability normalization).
  for (const row of ratePer(current, 'service', entities)) {
    if (judgedRate(row.retransmissions, row.bytes) > opts.retransThreshold) {
      anomalies.push({
        key: row.key, label: row.label, kind: 'retrans', metric: 'RETRANSMISSIONS',
        value: row.retransRate, baseline: opts.retransThreshold, events: row.retransmissions, bytes: row.bytes,
        severity: severity(row.key, row.retransRate, opts.retransThreshold),
      });
    }
    if (judgedRate(row.timeouts, row.bytes) > opts.timeoutThreshold) {
      anomalies.push({
        key: row.key, label: row.label, kind: 'timeout', metric: 'TIMEOUTS',
        value: row.timeoutRate, baseline: opts.timeoutThreshold, events: row.timeouts, bytes: row.bytes,
        severity: severity(row.key, row.timeoutRate, opts.timeoutThreshold),
      });
    }
  }

  // (b) SPIKE — relative jump AND min-absolute floor (rule in the module header).
  for (const metric of SPIKE_METRICS) {
    const pri = sumsByEntity(prior, metric, entities);
    const minDelta = SPIKE_MIN_DELTA[metric] ?? 0;
    for (const [key, value] of sumsByEntity(current, metric, entities)) {
      const baseline = pri.get(key) ?? 0;
      if (baseline <= 0 || value <= opts.sigma * baseline || opts.skip?.(key)) continue;
      if (value - baseline < minDelta) continue; // absolute floor — see SPIKE_MIN_DELTA
      anomalies.push({
        key, label: entities.nameOf(key), kind: 'spike', metric,
        value, baseline,
        severity: severity(key, value, opts.sigma * baseline),
      });
    }
  }

  if (opts.clusterOf) {
    const keys = new Set(anomalies.map((a) => a.key));
    const listed = (e: EndpointInfo) => { const key = entities.keyOf(e); return keys.has(key) ? key : undefined; };
    const clusters = clustersByKey([...current, ...prior], listed, opts.clusterOf);
    for (const a of anomalies) {
      const own = clusters.get(a.key);
      if (own) a.clusters = own;
    }
  }

  anomalies.sort(
    (x, y) =>
      SEVERITY_RANK[x.severity] - SEVERITY_RANK[y.severity] ||
      magnitude(y) - magnitude(x) ||
      x.key.localeCompare(y.key) ||
      x.kind.localeCompare(y.kind),
  );
  return anomalies;
}
