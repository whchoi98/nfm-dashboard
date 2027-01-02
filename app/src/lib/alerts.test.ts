import { describe, it, expect } from 'vitest';
import { deriveEvents, type AlertsInput } from './alerts';

const NOW = '2026-07-11T12:00:00.000Z';

const EMPTY: AlertsInput = { nhiByMonitor: [], collectionHistory: [] };

describe('deriveEvents', () => {
  it('returns [] for empty input', () => {
    expect(deriveEvents({ ...EMPTY, now: NOW })).toEqual([]);
  });

  it('degraded NHI monitor → critical nhi event linking to the monitor page', () => {
    const events = deriveEvents({
      ...EMPTY,
      now: NOW,
      nhiByMonitor: [
        { monitor: 'eks-cluster', degraded: true },
        { monitor: 'healthy-mon', degraded: false },
      ],
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      id: 'nhi:eks-cluster',
      kind: 'nhi',
      severity: 'critical',
      title: 'alerts.event.nhi',
      ts: NOW,
      href: '/monitors/eks-cluster',
    });
    expect(events[0]).toMatchObject({ label: 'eks-cluster' });
    expect(events[0].measured).toBeUndefined();
  });

  it('says the cluster of a degraded monitor where it is known', () => {
    const events = deriveEvents({ ...EMPTY, now: NOW, nhiByMonitor: [
      { monitor: 'a', degraded: true, cluster: 'blue' }, { monitor: 'b', degraded: true },
    ] });
    expect(events.map((e) => e.cluster)).toEqual(['blue', undefined]);
    expect('cluster' in events[1]).toBe(false);
  });

  it('collection cycle: failed>0 → warn; throttled-only → info; clean → nothing; ts = cycleTs', () => {
    const events = deriveEvents({
      ...EMPTY,
      now: NOW,
      collectionHistory: [
        { cycleTs: '2026-07-11T10:00:00Z', failed: 2, started: 10, throttled: 0 },
        { cycleTs: '2026-07-11T10:05:00Z', failed: 0, started: 10, throttled: 3 },
        { cycleTs: '2026-07-11T10:10:00Z', failed: 0, started: 10, throttled: 0 },
      ],
    });
    expect(events).toHaveLength(2);
    expect(events.find((e) => e.id === 'collection:2026-07-11T10:00:00Z')).toMatchObject({
      kind: 'collection',
      severity: 'warn',
      title: 'alerts.event.collection',
      measured: { key: 'alerts.detail.collectionFailed', params: { n: 2, total: 10 } },
      ts: '2026-07-11T10:00:00Z',
    });
    expect(events.find((e) => e.id === 'collection:2026-07-11T10:05:00Z')).toMatchObject({
      kind: 'collection',
      severity: 'info',
      title: 'alerts.event.collectionThrottled',
      measured: { key: 'alerts.detail.collectionThrottled', params: { n: 3, total: 10 } },
      ts: '2026-07-11T10:05:00Z',
    });
  });

  it('sorts by severity (critical > warn > info) then ts desc', () => {
    const events = deriveEvents({
      now: NOW,
      nhiByMonitor: [{ monitor: 'mon', degraded: true }],
      collectionHistory: [
        { cycleTs: '2026-07-11T09:00:00Z', failed: 1, started: 5, throttled: 0 },
        { cycleTs: '2026-07-11T10:00:00Z', failed: 1, started: 5, throttled: 0 },
        { cycleTs: '2026-07-11T11:00:00Z', failed: 0, started: 5, throttled: 2 },
      ],
    });
    expect(events.map((e) => e.severity)).toEqual(['critical', 'warn', 'warn', 'info']);
    expect(events[1].id).toBe('collection:2026-07-11T10:00:00Z');
    expect(events[2].id).toBe('collection:2026-07-11T09:00:00Z');
  });

  it('defaults ts to a valid ISO timestamp when now is not supplied', () => {
    const [e] = deriveEvents({ ...EMPTY, nhiByMonitor: [{ monitor: 'm', degraded: true }] });
    expect(Number.isNaN(Date.parse(e.ts))).toBe(false);
  });
});
