import { describe, expect, it } from 'vitest';
import { deliver, isKnown, summaryDue, type Policy } from './delivery';
import { FIRST_STATE, type Step } from './rules';
import type { EventKind, HeldReason, Incident, IncidentEvent, IncidentKind, JudgeState, Known } from './types';

const NOW = '2026-12-31T04:10:20.000Z';
const LONG_AGO = '2026-12-01T00:00:00.000Z';
const ON: Policy = { sending: true, now: NOW, known: [] };

const incident = (id: string, more: Partial<Incident> = {}): Incident => ({
  id, scope: 'flows', state: 'active', outcome: null, start: '2026-12-31T04:05:00Z', last: '2026-12-31T04:05:00Z', endedAt: null,
  targets: [], kinds: ['retrans'], toldKinds: ['retrans'], peaks: {}, restarts: 0, nth: 1, noTraffic: false, clusters: [], vpcs: [],
  told: true, messageAt: NOW, sentAt: null, held: null, figures: null, analysis: null, ...more,
});
const event = (id: string, kind: EventKind = 'start', more: Partial<IncidentEvent> = {}): IncidentEvent => ({
  incident: id, at: '2026-12-31T04:05:00Z', kind, targets: [`service:${id}`], kinds: ['retrans'], delivery: 'pending', ...more,
});
const state = (more: Partial<JudgeState> = {}): JudgeState => ({ ...FIRST_STATE, sendingSince: LONG_AGO, ...more });
const step = (events: IncidentEvent[], more: { state?: Partial<JudgeState>; incidents?: Incident[] } = {}): Step => ({
  state: state(more.state), events,
  incidents: more.incidents ?? [...new Set(events.map((e) => e.incident))].map((id) => incident(id)),
});
const known = (target: string, kind: IncidentKind = 'retrans', until = '2027-01-05T00:00:00.000Z'): Known => ({ target: `service:${target}`, kind, until, by: 'hong' });
const reasons = (s: Step): (HeldReason | 'pending' | undefined)[] => s.events.map((e) => (e.delivery === 'held' ? e.held : e.delivery as 'pending' | undefined));

describe('deliver', () => {
  it('puts all events of one judgement into one message', () => {
    const s = deliver(step([event('a'), event('b', 'raised'), event('a', 'worse', { seq: 2 })]), ON);
    expect(reasons(s)).toEqual(['pending', 'pending', 'pending']);
    expect(s.state.outbox).toEqual([{ kind: 'events', at: NOW, refs: [
      { id: 'a', at: '2026-12-31T04:05:00Z', event: 'start' }, { id: 'b', at: '2026-12-31T04:05:00Z', event: 'raised' },
      { id: 'a', at: '2026-12-31T04:05:00Z', event: 'worse', seq: 2 },
    ] }]);
    expect(s.state.day).toEqual({ date: '2026-12-31', messages: 1, more: false });
    expect(s.incidents.map((i) => i.held)).toEqual([null, null]);
  });

  it('leaves events alone that nobody should hear of', () => {
    const before = step([event('a', 'stop', { delivery: undefined }), event('a', 'start', { delivery: 'held', held: 'short' })]);
    const s = deliver(before, ON);
    expect(s.events).toEqual(before.events);
    expect(s.state.outbox).toEqual([]);
    expect(s.state.day.messages).toBe(0);
  });

  it('keeps messages that still wait', () => {
    const waiting = { kind: 'more', at: LONG_AGO } as const;
    expect(deliver(step([event('a')], { state: { outbox: [waiting] } }), ON).state.outbox).toHaveLength(2);
    expect(deliver(step([], { state: { outbox: [waiting] } }), ON).state.outbox).toEqual([waiting]);
  });

  it('sends nothing while it is switched off, and says so', () => {
    const s = deliver(step([event('a')]), { ...ON, sending: false });
    expect(reasons(s)).toEqual(['off']);
    expect(s.incidents[0].held).toBe('off');
    expect(s.state).toMatchObject({ outbox: [], sendingSince: null, day: { messages: 0 } });
  });

  it('remembers since when it is switched on', () => {
    expect(deliver(step([], { state: { sendingSince: null } }), ON).state.sendingSince).toBe(NOW);
    expect(deliver(step([], { state: { sendingSince: LONG_AGO } }), ON).state.sendingSince).toBe(LONG_AGO);
  });

  it('does not send the start of a problem that is older than the switch', () => {
    const old = { state: { sendingSince: '2026-12-31T04:05:00.001Z' } };
    expect(reasons(deliver(step([event('a'), event('b', 'raised')], old), ON))).toEqual(['before', 'before']);
    // One that was only recorded until now is new to everybody, whenever it started.
    expect(reasons(deliver(step([event('b', 'raised', { at: '2026-12-31T04:10:00Z' })], old), ON))).toEqual(['pending']);
    // What is new since then is worth a message.
    expect(reasons(deliver(step([event('a', 'target'), event('b', 'kind'), event('c', 'worse')], old), ON))).toEqual(['pending', 'pending', 'pending']);
    expect(reasons(deliver(step([event('a')], { state: { sendingSince: '2026-12-31T04:05:00.000Z' } }), ON))).toEqual(['pending']);
  });

  it('is silent about a known problem, but not about another kind or another target', () => {
    const policy = { ...ON, known: [known('a')] };
    expect(reasons(deliver(step([event('a')]), policy))).toEqual(['known']);
    expect(reasons(deliver(step([event('a', 'kind', { kinds: ['timeout'] })]), policy))).toEqual(['pending']);
    expect(reasons(deliver(step([event('a', 'start', { kinds: ['retrans', 'timeout'] })]), policy))).toEqual(['pending']);
    expect(reasons(deliver(step([event('a', 'start', { targets: ['service:a', 'service:b'] })]), policy))).toEqual(['pending']);
    expect(reasons(deliver(step([event('b')]), policy))).toEqual(['pending']);
  });

  it('forgets a known problem when its day is over', () => {
    expect(reasons(deliver(step([event('a')]), { ...ON, known: [known('a', 'retrans', NOW)] }))).toEqual(['pending']);
    expect(reasons(deliver(step([event('a')]), { ...ON, known: [known('a', 'retrans', '2026-12-31T04:10:21Z')] }))).toEqual(['known']);
  });

  it('gives the first reason that applies: off, before, known, limit', () => {
    const full = { date: '2026-12-31', messages: 20, more: true };
    const all = { state: { sendingSince: '2026-12-31T04:06:00.000Z', day: full } };
    const policy = { ...ON, known: [known('a')] };
    expect(reasons(deliver(step([event('a')], all), { ...policy, sending: false }))).toEqual(['off']);
    expect(reasons(deliver(step([event('a')], all), policy))).toEqual(['before']);
    expect(reasons(deliver(step([event('a')], { state: { day: full } }), policy))).toEqual(['known']);
    expect(reasons(deliver(step([event('a')], { state: { day: full } }), ON))).toEqual(['limit']);
  });

  it('sends twenty messages a day, says once that there is more, and starts again on the next Korean day', () => {
    let s = step([]);
    const kinds: string[] = [];
    const judge = (now: string) => {
      s = deliver({ ...step([event('a', 'worse')]), state: { ...s.state, outbox: [] } }, { ...ON, now });
      kinds.push(...s.state.outbox.map((o) => o.kind), String(reasons(s)[0]));
    };
    for (let i = 0; i < 20; i++) judge(NOW);
    expect(kinds.filter((k) => k === 'events')).toHaveLength(20);
    kinds.length = 0;
    judge(NOW);
    judge('2026-12-31T14:59:59.000Z');
    expect(kinds).toEqual(['more', 'limit', 'limit']);
    kinds.length = 0;
    judge('2026-12-31T15:00:00.000Z');
    expect(kinds).toEqual(['events', 'pending']);
    expect(s.state.day).toEqual({ date: '2027-01-01', messages: 1, more: false });
  });

  it('counts messages, not events', () => {
    const s = deliver(step(Array.from({ length: 30 }, (_, i) => event(`i${i}`))), ON);
    expect(s.state.day.messages).toBe(1);
    expect(reasons(s).every((r) => r === 'pending')).toBe(true);
  });

  it('writes the reason on an incident only when none of its events is sent', () => {
    const s = deliver(step([event('a'), event('a', 'kind', { kinds: ['timeout'] }), event('b')]), { ...ON, known: [known('a'), known('b')] });
    expect(reasons(s)).toEqual(['known', 'pending', 'known']);
    expect(s.incidents.map((i) => i.held)).toEqual([null, 'known']);
  });

  it('changes nothing in its input', () => {
    const input = step([event('a')], { state: { day: { date: '2026-12-31', messages: 3, more: false } } });
    const copy = structuredClone(input);
    deliver(input, ON);
    expect(input).toEqual(copy);
  });
});

describe('isKnown', () => {
  it('needs every target with every kind', () => {
    const list = [known('a'), known('b'), known('a', 'timeout')];
    expect(isKnown(list, ['service:a', 'service:b'], ['retrans'], NOW)).toBe(true);
    expect(isKnown(list, ['service:a', 'service:b'], ['retrans', 'timeout'], NOW)).toBe(false);
    expect(isKnown(list, [], [], NOW)).toBe(false);
  });
});

describe('summaryDue', () => {
  it('is due once between 09:00 and 09:59 in Korea', () => {
    expect(summaryDue(state(), '2026-12-30T23:59:59.000Z')).toBeNull();
    expect(summaryDue(state(), '2026-12-31T00:00:00.000Z')).toBe('2026-12-31');
    expect(summaryDue(state(), '2026-12-31T00:59:59.000Z')).toBe('2026-12-31');
    expect(summaryDue(state(), '2026-12-31T01:00:00.000Z')).toBeNull();
    expect(summaryDue(state({ summaryDay: '2026-12-31' }), '2026-12-31T00:01:00.000Z')).toBeNull();
    expect(summaryDue(state({ summaryDay: '2026-12-30' }), '2026-12-31T00:01:00.000Z')).toBe('2026-12-31');
  });

  it('is never due while sending is off', () => {
    expect(summaryDue(state({ sendingSince: null }), '2026-12-31T00:00:00.000Z')).toBeNull();
  });
});
