// Alerts event derivation (Phase 8 Task 1). Pure functions, no I/O.
// Builds a derived event feed from signals the dashboard already collects:
// CW HealthIndicator degradation, reliability threshold breaches, collector
// cycle failures/throttling, and window-over-window retrans/timeout spikes.
// Consumed by /api/alerts — the route exposes the events as JSON verbatim.
//
// i18n contract: `title` and `measured.key` are translation KEYS (alerts.event.*,
// alerts.detail.*) the page resolves via t(); `label` and `measured.params` are data.

import { MIN_EVENTS } from './analytics/aggregate';
import { breachSeverity, type Counts } from './analytics/reliability';
import { formatRate, MANY_PERCENT, timesOf } from './format';

export type AlertSeverity = 'critical' | 'warn' | 'info';
export type AlertKind = 'nhi' | 'breach' | 'collection' | 'spike';

export interface AlertEvent {
  id: string;
  severity: AlertSeverity;
  kind: AlertKind;
  /** i18n key (alerts.event.*) — the page renders t(title). */
  title: string;
  /** The monitor or entity the event is about; a collection cycle has none. */
  label?: string;
  /** The EKS cluster of a degraded monitor. */
  cluster?: string;
  /** What was measured: the page renders t(measured.key, measured.params). */
  measured?: { key: string; params: Record<string, string | number> };
  /** ISO timestamp: the cycle's own ts for collection events, `now` otherwise. */
  ts: string;
  href?: string;
}

export interface AlertsInput {
  /** Latest CW HealthIndicator per monitor: degraded ⇔ latest value > 0. */
  nhiByMonitor: { monitor: string; degraded: boolean; cluster?: string }[];
  /** reliabilityLens(...).breaches — already threshold-filtered. */
  breaches: (Counts & { label: string; retransRate: number; timeoutRate: number })[];
  /** Collector cycles (CollectionStatus.stats flattened). */
  collectionHistory: { cycleTs: string; failed: number; started: number; throttled?: number }[];
  /** moversLens retransmissions+timeouts movers. */
  movers: { label: string; metric: string; deltaPct: number | null; direction: string; current: number }[];
  /** Timestamp for signals without their own (nhi/breach/spike); defaults to now. */
  now?: string;
}

/** Minimum window-over-window increase (%) for a retrans/timeout mover to count as a spike. */
export const SPIKE_DELTA_PCT = 100;

const SEVERITY_RANK: Record<AlertSeverity, number> = { critical: 0, warn: 1, info: 2 };

/**
 * Derive the alert event feed from already-collected signals. Rules:
 * - degraded NHI monitor → critical (AWS-detected network impairment);
 * - each reliability breach → critical beyond twice its threshold, warn otherwise (breachSeverity);
 * - collection cycle with failed>0 → warn, throttled-only → info, clean → nothing;
 * - retrans/timeout mover rising ≥ SPIKE_DELTA_PCT% vs prior window → warn
 *   (deltaPct null = no baseline → skipped: growth is not measurable; so are fewer than MIN_EVENTS events).
 * Sorted by severity (critical > warn > info), then ts desc, then id for stability.
 */
export function deriveEvents(input: AlertsInput): AlertEvent[] {
  const now = input.now ?? new Date().toISOString();
  const events: AlertEvent[] = [];

  for (const m of input.nhiByMonitor) {
    if (!m.degraded) continue;
    events.push({
      id: `nhi:${m.monitor}`,
      severity: 'critical',
      kind: 'nhi',
      title: 'alerts.event.nhi',
      label: m.monitor,
      ...(m.cluster ? { cluster: m.cluster } : {}),
      ts: now,
      href: `/monitors/${encodeURIComponent(m.monitor)}`,
    });
  }

  for (const b of input.breaches) {
    events.push({
      id: `breach:${b.label}`,
      severity: breachSeverity(b) ?? 'warn',
      kind: 'breach',
      title: 'alerts.event.breach',
      label: b.label,
      measured: { key: 'alerts.detail.breach', params: { retrans: formatRate(b.retransRate), timeout: formatRate(b.timeoutRate) } },
      ts: now,
      href: '/insights?tab=reliability',
    });
  }

  for (const c of input.collectionHistory) {
    const throttled = c.throttled ?? 0;
    if (c.failed <= 0 && throttled <= 0) continue;
    const hasFailures = c.failed > 0;
    events.push({
      id: `collection:${c.cycleTs}`,
      severity: hasFailures ? 'warn' : 'info',
      kind: 'collection',
      title: hasFailures ? 'alerts.event.collection' : 'alerts.event.collectionThrottled',
      measured: hasFailures
        ? { key: 'alerts.detail.collectionFailed', params: { n: c.failed, total: c.started } }
        : { key: 'alerts.detail.collectionThrottled', params: { n: throttled, total: c.started } },
      ts: c.cycleTs,
      href: '/agents',
    });
  }

  for (const m of input.movers) {
    if (m.direction !== 'up' || m.deltaPct === null || m.deltaPct < SPIKE_DELTA_PCT) continue;
    if ((m.metric !== 'RETRANSMISSIONS' && m.metric !== 'TIMEOUTS') || m.current < MIN_EVENTS) continue;
    events.push({
      id: `spike:${m.metric}:${m.label}`,
      severity: 'warn',
      kind: 'spike',
      title: m.metric === 'RETRANSMISSIONS' ? 'alerts.event.spikeRetrans' : 'alerts.event.spikeTimeout',
      label: m.label,
      measured: m.deltaPct >= MANY_PERCENT
        ? { key: 'alerts.detail.spikeTimes', params: { factor: timesOf(m.deltaPct) } }
        : { key: 'alerts.detail.spike', params: { pct: Math.round(m.deltaPct) } },
      ts: now,
      href: '/insights?tab=movers',
    });
  }

  events.sort(
    (x, y) =>
      SEVERITY_RANK[x.severity] - SEVERITY_RANK[y.severity] ||
      y.ts.localeCompare(x.ts) ||
      x.id.localeCompare(y.id),
  );
  return events;
}
