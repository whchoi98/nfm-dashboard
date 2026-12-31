import { describe, expect, it } from 'vitest';
import type { Incident, IncidentEvent, IncidentRow, JudgeStatus } from './types';
import { incidentByTarget, inCluster, inPeriod, judgeIsLate, orderRows, questionAbout, timeline } from './view';

const NOW = Date.parse('2026-12-31T06:10:00Z');
const row = (id: string, over: Partial<IncidentRow>) => ({ id, state: 'active', start: '2026-12-31T00:00:00.000Z', last: '2026-12-31T06:00:00.000Z', endedAt: null, ...over }) as IncidentRow;

describe('orderRows', () => {
  it('puts what goes on first, then the newest', () => {
    const rows = [
      row('ended', { state: 'ended', last: '2026-12-31T05:00:00.000Z' }), row('stopped', { state: 'stopped', last: '2026-12-31T05:30:00.000Z' }),
      row('older', { last: '2026-12-31T04:00:00.000Z' }), row('newer', {}),
    ];
    expect(orderRows(rows).map((r) => r.id)).toEqual(['newer', 'older', 'stopped', 'ended']);
    expect(rows[0].id).toBe('ended');
  });
});

describe('inPeriod', () => {
  it('drops what ended before a period that moves on while the page is open', () => {
    const ended = (endedAt: string) => row('x', { state: 'ended', endedAt });
    expect(inPeriod(ended('2026-12-30T06:11:00.000Z'), 1, NOW)).toBe(true);
    expect(inPeriod(ended('2026-12-30T06:09:00.000Z'), 1, NOW)).toBe(false);
    expect(inPeriod(row('x', { start: '2026-11-01T00:00:00.000Z', state: 'stopped' }), 1, NOW)).toBe(true);
  });
});

describe('inCluster', () => {
  it('has the incidents of the cluster and those that concern the whole account', () => {
    const inBlue = (over: Partial<IncidentRow>) => inCluster(row('x', { scope: 'flows', clusters: [], ...over }), 'blue');
    expect(inBlue({ clusters: ['blue', 'green'] })).toBe(true);
    expect(inBlue({ clusters: ['green'] })).toBe(false);
    expect(inBlue({ scope: 'health' })).toBe(true);
    // A monitor belongs to its cluster; flows of a monitor of VPCs belong to none.
    expect(inBlue({ scope: 'health', clusters: ['green'] })).toBe(false);
    expect(inBlue({})).toBe(false);
    expect(inCluster(row('x', { scope: 'flows', clusters: [] }), 'all')).toBe(true);
  });
});

describe('incidentByTarget', () => {
  const about = (id: string, keys: string[], over: Partial<IncidentRow> = {}) =>
    row(id, { targets: keys.map((key) => ({ key }) as IncidentRow['targets'][number]), ...over });

  it('finds the incident of each of its targets', () => {
    const found = incidentByTarget([about('a', ['service:x/a', 'service:x/b']), about('m', ['monitor:m'])]);
    expect(Object.fromEntries([...found].map(([key, r]) => [key, r.id]))).toEqual({ 'service:x/a': 'a', 'service:x/b': 'a', 'monitor:m': 'm' });
  });

  it('of two incidents with the same target takes the one that goes on, then the newer one', () => {
    const stopped = about('stopped', ['k'], { state: 'stopped' });
    const older = about('older', ['k'], { last: '2026-12-31T04:00:00.000Z' });
    for (const rows of [[stopped, older, about('newer', ['k'])], [about('newer', ['k']), older, stopped]]) {
      expect(incidentByTarget(rows).get('k')!.id).toBe('newer');
    }
    expect(incidentByTarget([stopped, older]).get('k')!.id).toBe('older');
  });
});

describe('judgeIsLate', () => {
  it('is late after twenty minutes without newer data, and before the first judgement', () => {
    const at = (cycleTs: string | null) => ({ cycleTs }) as JudgeStatus;
    expect(judgeIsLate(at('2026-12-31T05:50:00.000Z'), NOW)).toBe(false);
    expect(judgeIsLate(at('2026-12-31T05:49:00.000Z'), NOW)).toBe(true);
    expect(judgeIsLate(at(null), NOW)).toBe(true);
  });
});

describe('timeline', () => {
  const event = (at: string, kind: IncidentEvent['kind'], more: Partial<IncidentEvent> = {}): IncidentEvent => ({ incident: 'x', at, kind, ...more });

  it('makes one line of the stops and restarts of a Korean day, at the last of them', () => {
    const start = event('2026-12-30T01:00:00.000Z', 'start');
    const note = event('2026-12-30T05:00:00.000Z', 'note', { text: 'a' });
    const worse = event('2026-12-30T14:00:00.000Z', 'worse');
    const alone = event('2026-12-30T15:10:00.000Z', 'stop');
    expect(timeline([
      start, event('2026-12-30T02:00:00.000Z', 'stop'), event('2026-12-30T03:00:00.000Z', 'restart'), note,
      event('2026-12-30T06:00:00.000Z', 'stop'), event('2026-12-30T07:00:00.000Z', 'restart'), event('2026-12-30T08:00:00.000Z', 'stop'), worse,
      // 00:10 of the next day in Korea.
      alone,
    ])).toEqual([
      { at: start.at, event: start }, { at: note.at, event: note },
      { at: '2026-12-30T08:00:00.000Z', stops: 3, restarts: 2 },
      { at: worse.at, event: worse }, { at: alone.at, event: alone },
    ]);
  });

  it('is empty without events', () => expect(timeline([])).toEqual([]));
});

describe('questionAbout', () => {
  const incident = (over: Partial<Incident>) => ({
    id: 'x', scope: 'flows', state: 'active', start: '2026-12-31T02:05:00.000Z', last: '2026-12-31T06:00:00.000Z', kinds: ['retrans', 'timeout'],
    targets: [{ key: 'service:shop/cart', name: 'shop/cart', kind: 'service', namespace: 'shop', since: '', fresh: true, told: true }], ...over }) as Incident;
  const view = (range: string) => ({ range, namespace: 'all', category: 'all' });

  it('asks about the targets, in the last hour while the problem goes on', () => {
    expect(questionAbout((k) => k, incident({}), NOW)).toEqual({
      topic: 'incident', focus: ['shop/cart'], view: view('1h'),
      params: { name: 'shop/cart', start: '2026-12-31 11:05', kinds: 'incidents.kind.retrans, incidents.kind.timeout' },
    });
  });

  it('asks about the shortest range that has the start once it is over', () => {
    const range = (start: string) => questionAbout((k) => k, incident({ state: 'stopped', start }), NOW)?.view.range;
    expect(range('2026-12-31T05:20:00.000Z')).toBe('1h');
    expect(range('2026-12-31T03:20:00.000Z')).toBe('3h');
    expect(range('2026-12-31T02:05:00.000Z')).toBe('24h');
    expect(range('2026-12-25T02:05:00.000Z')).toBe('7d');
  });

  it('has no question when the flows of that time are gone', () => {
    expect(questionAbout((k) => k, incident({ state: 'ended', start: '2026-12-24T06:00:00.000Z' }), NOW)).toBeNull();
    // What goes on has figures, however long ago it began.
    expect(questionAbout((k) => k, incident({ start: '2026-12-01T06:00:00.000Z' }), NOW)?.view.range).toBe('1h');
  });

  it('asks about the collection for a monitor', () => {
    const nhi = incident({ scope: 'health', kinds: ['nhi'], targets: [{ key: 'monitor:nfm-a', name: 'nfm-a', kind: 'monitor', namespace: null, since: '', fresh: true, told: true }] });
    expect(questionAbout((k) => k, nhi, NOW)).toMatchObject({ topic: 'incidentMonitor', focus: ['nfm-a'] });
  });
});
