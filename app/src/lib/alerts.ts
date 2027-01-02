// The event feed of /api/alerts. Pure functions, no I/O: degraded monitors
// (CloudWatch HealthIndicator) and collection cycles with failed or throttled
// queries. What services and servers do is no event: the route lists it as
// targets, judged once for all pages by attentionNow (ADR-025).
//
// i18n contract: `title` and `measured.key` are translation KEYS (alerts.event.*,
// alerts.detail.*) the page resolves via t(); `label` and `measured.params` are data.

export type AlertSeverity = 'critical' | 'warn' | 'info';
export type AlertKind = 'nhi' | 'collection';

export interface AlertEvent {
  id: string;
  severity: AlertSeverity;
  kind: AlertKind;
  /** i18n key (alerts.event.*) — the page renders t(title). */
  title: string;
  /** The monitor the event is about; a collection cycle has none. */
  label?: string;
  /** The EKS cluster of a degraded monitor. */
  cluster?: string;
  /** What was measured: the page renders t(measured.key, measured.params). */
  measured?: { key: string; params: Record<string, string | number> };
  /** ISO timestamp: the cycle's own ts for collection events, `now` otherwise. */
  ts: string;
  href: string;
}

export interface AlertsInput {
  /** Latest CW HealthIndicator per monitor: degraded ⇔ latest value > 0. */
  nhiByMonitor: { monitor: string; degraded: boolean; cluster?: string }[];
  /** Collector cycles (CollectionStatus.stats flattened). */
  collectionHistory: { cycleTs: string; failed: number; started: number; throttled?: number }[];
  /** Timestamp for the monitors, which have none of their own; defaults to now. */
  now?: string;
}

const SEVERITY_RANK: Record<AlertSeverity, number> = { critical: 0, warn: 1, info: 2 };

/**
 * - degraded NHI monitor → critical (AWS-detected network impairment);
 * - collection cycle with failed>0 → warn, throttled-only → info, clean → nothing.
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

  events.sort(
    (x, y) =>
      SEVERITY_RANK[x.severity] - SEVERITY_RANK[y.severity] ||
      y.ts.localeCompare(x.ts) ||
      x.id.localeCompare(y.id),
  );
  return events;
}
