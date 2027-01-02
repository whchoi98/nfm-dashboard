import { CloudWatchClient, ListMetricsCommand, GetMetricDataCommand,
  type Metric, type Dimension } from '@aws-sdk/client-cloudwatch';
import type { Series } from './analytics/aggregate';

const REGION = process.env.AWS_REGION ?? 'ap-northeast-2';
const NAMESPACE = 'AWS/NetworkFlowMonitor';

let client: CloudWatchClient | undefined;
function cw(): CloudWatchClient {
  return (client ??= new CloudWatchClient({ region: REGION }));
}

export interface NfmSeries { metric: string; monitor: string; monitorArn?: string;
  timestamps: string[]; values: number[]; }

/**
 * CW HealthIndicator series (keys "HealthIndicator:<monitor>") → per-monitor
 * Series lanes (0 = healthy / > 0 = degraded, stat Maximum). Same mapping as the
 * reliability route's buildReliabilityCw, minus the worst-case aggregate the
 * scorecard lens derives itself (breachTimeline). Used by the scorecard route.
 */
export function healthByMonitor(cwSeries: Record<string, NfmSeries>): Record<string, Series> {
  const byMonitor: Record<string, Series> = {};
  for (const [key, s] of Object.entries(cwSeries)) {
    if (!key.startsWith('HealthIndicator:')) continue;
    const monitor = s.monitor || key.slice('HealthIndicator:'.length);
    byMonitor[monitor] = {
      label: monitor,
      points: s.timestamps.map((t, i) => ({ t, v: s.values[i] ?? 0 })),
    };
  }
  return byMonitor;
}

// NFM publishes metrics with dimension MonitorId whose value is the monitor ARN
// (arn:...:monitor/<name>) — NOT MonitorName. Dimensions are therefore discovered via
// ListMetrics and passed to GetMetricData verbatim rather than assumed.
function monitorOf(dims: Dimension[] | undefined): { name: string; arn?: string } {
  const monId = dims?.find(d => d.Name === 'MonitorId')?.Value;
  if (monId) return { name: monId.split('/').pop() ?? monId, arn: monId };
  const first = dims?.[0]?.Value;
  return { name: first ?? 'unknown' };
}

function statFor(metricName: string): string {
  if (metricName === 'RoundTripTime') return 'Average';
  if (metricName === 'HealthIndicator') return 'Maximum';
  return 'Sum'; // DataTransferred / Retransmissions / Timeouts
}

async function listNfmMetrics(metricName?: string): Promise<Metric[]> {
  const metrics: Metric[] = [];
  let nextToken: string | undefined;
  do {
    const res = await cw().send(new ListMetricsCommand({ Namespace: NAMESPACE, MetricName: metricName, NextToken: nextToken }));
    metrics.push(...(res.Metrics ?? []));
    nextToken = res.NextToken;
  } while (nextToken);
  return metrics;
}

/** Distinct NFM monitor names discovered from CloudWatch metric dimensions, sorted: the answer has no fixed order. */
export async function listMonitorNames(): Promise<string[]> {
  const metrics = await listNfmMetrics();
  const names = new Set<string>();
  for (const m of metrics) {
    const { name, arn } = monitorOf(m.Dimensions);
    if (arn) names.add(name);
  }
  return [...names].sort();
}

/**
 * The health that AWS reports per monitor (0 is healthy): the latest value of the last 15 minutes.
 * A monitor without a value is not in the answer. Asks for this metric only, since the judge of the
 * incidents does so every five minutes.
 */
export async function getHealthIndicators(now = Date.now()): Promise<Record<string, number>> {
  const metrics = await listNfmMetrics('HealthIndicator');
  if (metrics.length === 0) return {};
  const res = await cw().send(new GetMetricDataCommand({
    StartTime: new Date(now - 15 * 60_000), EndTime: new Date(now), ScanBy: 'TimestampAscending',
    MetricDataQueries: metrics.slice(0, 500).map((m, i) => ({ Id: `m${i}`, MetricStat: {
      Metric: { Namespace: NAMESPACE, MetricName: m.MetricName, Dimensions: m.Dimensions }, Period: 300, Stat: statFor('HealthIndicator') } })),
  }));
  return Object.fromEntries((res.MetricDataResults ?? []).flatMap((r) => {
    const value = r.Values?.at(-1);
    return value === undefined ? [] : [[monitorOf(metrics[Number(r.Id?.slice(1))]?.Dimensions).name, value]];
  }));
}

/**
 * Hourly DataTransferred sums → mean bytes per 5 minutes, so the value reads in
 * the same unit at both grains. Averages and event counters stay as they are.
 */
export function hourlyToFiveMinuteMean(series: Record<string, NfmSeries>): Record<string, NfmSeries> {
  return Object.fromEntries(Object.entries(series).map(([key, s]) =>
    [key, s.metric === 'DataTransferred' ? { ...s, values: s.values.map((v) => v / 12) } : s]));
}

/** How long one answer serves the pollers that ask for the same window. */
const KEEP_MS = 30_000;
/** The same for a window that ended over an hour ago, whose values no longer change. */
const KEEP_PAST_MS = 300_000;
type Kept = { p: Promise<Record<string, NfmSeries>>; until: number };
/** Requests in flight (until: Infinity) and recent answers, shared by every route. */
const kept = new Map<string, Kept>();

/** For tests: forget every kept answer. */
export function resetNfmMetricsCache(): void {
  kept.clear();
}

const keptKey = (minutes: number, periodSeconds: 300 | 3600, now: number, whole = false, only = '') =>
  `${minutes}|${periodSeconds}|${Math.floor(now / 300_000)}|${whole}|${only}`;

/**
 * True when getNfmMetrics(minutes), without opts, would answer from a kept answer:
 * not for a request in flight. Only looks; asks nothing and drops nothing.
 */
export function isNfmMetricsCached(minutes = 60): boolean {
  const now = Date.now();
  const until = kept.get(keptKey(minutes, 300, now))?.until;
  return until !== undefined && until !== Infinity && until > now;
}

/**
 * Time series for every AWS/NetworkFlowMonitor metric over the last `minutes`,
 * keyed by `<MetricName>:<monitorName>`. Returns {} when no metrics exist.
 * At 3600 s the start is moved back to the hour, so the result is whole hours
 * plus the one in progress.
 * Calls for the same minutes, period and 5-minute grid of `now` share one request
 * and its answer for 30 s, or for 5 minutes when `now` is over an hour ago; failures are
 * not kept. Each caller gets its own copy. `only` limits the answer to one metric.
 * CloudWatch can answer with a part of the points; `whole` makes that a failure.
 */
export async function getNfmMetrics(
  minutes = 60,
  opts: { periodSeconds?: 300 | 3600; now?: number; whole?: boolean; only?: string } = {},
): Promise<Record<string, NfmSeries>> {
  const { periodSeconds = 300, now = Date.now(), whole = false, only } = opts;
  for (const [k, v] of kept) if (v.until <= Date.now()) kept.delete(k);
  const key = keptKey(minutes, periodSeconds, now, whole, only);
  let entry = kept.get(key);
  if (!entry) {
    const fresh: Kept = { p: readNfmMetrics(minutes, periodSeconds, now, whole, only), until: Infinity };
    kept.set(key, fresh);
    fresh.p.then(
      () => { fresh.until = Date.now() + (Date.now() - now > 3_600_000 ? KEEP_PAST_MS : KEEP_MS); },
      () => { if (kept.get(key) === fresh) kept.delete(key); },
    );
    entry = fresh;
  }
  return structuredClone(await entry.p);
}

async function readNfmMetrics(
  minutes: number,
  periodSeconds: 300 | 3600,
  now: number,
  whole: boolean,
  only?: string,
): Promise<Record<string, NfmSeries>> {
  const metrics = await listNfmMetrics(only);
  if (metrics.length === 0) return {};
  const end = new Date(now);
  let startMs = now - minutes * 60000;
  if (periodSeconds === 3600) startMs -= startMs % 3_600_000;
  const start = new Date(startMs);
  const out: Record<string, NfmSeries> = {};
  /** The last status per series: with several pages every one but the last is partial. */
  const status = new Map<string, string | undefined>();
  for (let i = 0; i < metrics.length; i += 500) { // GetMetricData caps at 500 queries/call
    const chunk = metrics.slice(i, i + 500);
    const queries = chunk.map((m, j) => ({ Id: `m${i + j}`, MetricStat: {
      Metric: { Namespace: NAMESPACE, MetricName: m.MetricName, Dimensions: m.Dimensions },
      Period: periodSeconds, Stat: statFor(m.MetricName ?? '') } }));
    let nextToken: string | undefined;
    do {
      const res = await cw().send(new GetMetricDataCommand({ StartTime: start, EndTime: end,
        MetricDataQueries: queries, ScanBy: 'TimestampAscending', NextToken: nextToken }));
      for (const r of res.MetricDataResults ?? []) {
        const idx = Number((r.Id ?? '').slice(1));
        const m = metrics[idx];
        if (!m || !r.Id?.startsWith('m') || Number.isNaN(idx)) continue;
        const { name, arn } = monitorOf(m.Dimensions);
        const key = `${m.MetricName}:${name}`;
        const s = (out[key] ??= { metric: m.MetricName ?? '', monitor: name, monitorArn: arn,
          timestamps: [], values: [] });
        s.timestamps.push(...(r.Timestamps ?? []).map(t => new Date(t).toISOString()));
        s.values.push(...(r.Values ?? []));
        status.set(key, r.StatusCode);
      }
      nextToken = res.NextToken;
    } while (nextToken);
  }
  const partial = [...status].filter(([, code]) => code !== 'Complete');
  if (whole && partial.length > 0) throw new Error(`CloudWatch answered in part: ${partial.map((p) => p.join(' ')).join(', ')}`);
  return out;
}
