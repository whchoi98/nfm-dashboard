import { describe, expect, it } from 'vitest';
import type { Observation } from './observe';
import { FIRST_STATE, incidentId, judgeFlows, judgeHealth, type Step } from './rules';
import type { Incident, IncidentEvent, IncidentFigures, IncidentKind, JudgeState } from './types';

const T0 = Date.parse('2026-12-31T04:00:00Z');
/** Minutes after the first judgement. */
const at = (min: number) => new Date(T0 + min * 60_000).toISOString().replace(/\.\d+Z/, 'Z');
const FIGURES: IncidentFigures = { at: '', targets: [], connections: [], nodes: [], azs: [] };

interface Entry { kinds?: IncidentKind[]; rate?: number; timeouts?: number; buckets?: number; peer?: string; warn?: boolean; first?: string; last?: string }
/** One entry of the list; without more it is a critical retransmission rate in five buckets. */
const entry = (name: string, now: number, e: Entry = {}): Observation => {
  const kinds = e.warn ? [] : e.kinds ?? ['retrans'];
  const missing = kinds.includes('missing');
  return {
    key: `service:${name}`, name, kind: 'service', namespace: 'shop', severity: e.warn || missing ? 'warn' : 'critical', kinds,
    rates: {
      ...(kinds.includes('retrans') || e.warn ? { retrans: { value: e.rate ?? 30, bar: 10 } } : {}),
      ...(kinds.includes('timeout') ? { timeout: { value: e.timeouts ?? 20, bar: 5 } } : {}),
    },
    buckets: missing ? 0 : e.buckets ?? 5, first: e.first ?? at(now - 20), last: e.last ?? at(now),
    peer: e.peer ? `service:${e.peer}` : null, clusters: ['one'], vpcs: ['vpc-1'],
  };
};

type List = Record<string, Entry>;
interface More { whole?: number; compared?: boolean; observed?: boolean; idle?: string[] }

/** Runs judgements one after the other, as the judge does. */
class Judge {
  state: JudgeState = FIRST_STATE;
  incidents = new Map<string, Incident>();
  events: IncidentEvent[] = [];
  last: Step | null = null;

  private take(step: Step) {
    this.last = step;
    this.state = step.state;
    for (const i of step.incidents) this.incidents.set(i.id, i);
    this.events.push(...step.events);
    return step;
  }
  private open = () => this.state.open.map(({ id }) => this.incidents.get(id)!);

  see(min: number, list: List = {}, { whole = 24, compared = true, observed = true, idle = [] }: More = {}) {
    return this.take(judgeFlows(this.state, this.open(), {
      at: at(min), cycleTs: at(min).replace('00Z', '07Z'), whole, compared, observed,
      observations: Object.entries(list).map(([name, e]) => entry(name, min, e)),
      bytes: (key) => (idle.includes(key.replace('service:', '')) ? 0 : 1e9), figures: () => ({ ...FIGURES, at: at(min) }),
    }));
  }
  /** The same list every five minutes, both ends included. */
  hold(from: number, to: number, list: List = {}, more?: More) {
    for (let m = from; m <= to; m += 5) this.see(m, list, more);
  }
  health(min: number, monitors: Record<string, boolean>) {
    return this.take(judgeHealth(this.state, this.open(), {
      at: at(min), monitors: Object.entries(monitors).map(([name, degraded]) => ({ name, degraded, cluster: 'one' })),
    }));
  }
  get all() { return [...this.incidents.values()]; }
  get one() { expect(this.incidents.size).toBe(1); return this.all[0]; }
  names = (i: Incident) => i.targets.map((t) => t.name);
  pending = () => this.events.filter((e) => e.delivery === 'pending').map((e) => e.kind);
  kinds = () => this.events.map((e) => e.kind);
}

describe('what is recorded and what is told', () => {
  it('tells of a critical rate with events in three buckets', () => {
    const j = new Judge();
    j.see(0, { cart: { buckets: 3 } });
    expect(j.one).toMatchObject({
      id: incidentId(at(-20), 'service:cart'), scope: 'flows', state: 'active', start: at(-20), last: at(0), told: true, held: null,
      kinds: ['retrans'], toldKinds: ['retrans'], peaks: { retrans: 30 }, restarts: 0, nth: 1, clusters: ['one'], vpcs: ['vpc-1'],
      messageAt: at(0), sentAt: null, noTraffic: false, outcome: null, analysis: null,
      targets: [{ key: 'service:cart', name: 'cart', kind: 'service', namespace: 'shop', since: at(-20), fresh: true, told: true }],
    });
    expect(j.one.figures?.at).toBe(at(0));
    expect(j.events).toEqual([{ incident: j.one.id, at: at(-20), kind: 'start', targets: ['service:cart'], kinds: ['retrans'], rates: { retrans: { value: 30, bar: 10 } }, delivery: 'pending' }]);
  });

  it('only records a rate with events in one or two buckets, and tells of it once it has three', () => {
    const j = new Judge();
    j.see(0, { cart: { buckets: 2 } });
    expect(j.one).toMatchObject({ told: false, held: 'short', messageAt: null, toldKinds: [] });
    expect(j.events).toMatchObject([{ kind: 'start', delivery: 'held', held: 'short' }]);
    j.see(5, { cart: { buckets: 2 } });
    expect(j.events).toHaveLength(1);
    j.see(10, { cart: { buckets: 3 } });
    expect(j.one).toMatchObject({ told: true, held: null, messageAt: at(10) });
    expect(j.one.figures?.at).toBe(at(10));
    expect(j.events.at(-1)).toMatchObject({ kind: 'raised', at: at(10), delivery: 'pending' });
  });

  it('only records a spike', () => {
    const j = new Judge();
    j.hold(0, 60, { cart: { kinds: ['spike'], buckets: 12 } });
    expect(j.one).toMatchObject({ told: false, held: 'spike', kinds: ['spike'] });
    expect(j.pending()).toEqual([]);
    j.see(65, { cart: { kinds: ['spike', 'retrans'], buckets: 1 } });
    expect(j.one).toMatchObject({ told: false, held: 'short', kinds: ['spike', 'retrans'] });
    expect(j.events.at(-1)).toMatchObject({ kind: 'kind', kinds: ['retrans'], delivery: 'held', held: 'short' });
  });

  it('tells of a missing service, although it is only a warning', () => {
    const j = new Judge();
    j.see(0, { cart: { kinds: ['missing'] } }, { idle: ['cart'] });
    expect(j.one).toMatchObject({ told: true, kinds: ['missing'], noTraffic: true });
    expect(j.pending()).toEqual(['start']);
  });

  it('neither records nor tells a warning', () => {
    const j = new Judge();
    j.hold(0, 60, { cart: { warn: true } });
    expect(j.all).toEqual([]);
    expect(j.state.open).toEqual([]);
  });
});

describe('the scope of an incident', () => {
  it('is one for both ends of a connection', () => {
    const j = new Judge();
    j.see(0, { cart: { peer: 'redis' }, redis: { peer: 'cart' } });
    expect(j.names(j.one)).toEqual(['cart', 'redis']);
    expect(j.pending()).toEqual(['start']);
  });

  it('is two for two problems without a connection', () => {
    const j = new Judge();
    j.see(0, { cart: {}, mail: {} });
    expect(j.all.map(j.names)).toEqual([['cart'], ['mail']]);
  });

  it('takes in a new target that has its problem with one of its targets', () => {
    const j = new Judge();
    j.see(0, { cart: { peer: 'redis' }, redis: { peer: 'cart' } });
    j.see(5, { redis: { peer: 'mail' }, mail: { peer: 'redis' } });
    expect(j.names(j.one)).toEqual(['cart', 'redis', 'mail']);
    expect(j.events.at(-1)).toMatchObject({ kind: 'target', targets: ['service:mail'], delivery: 'pending' });
  });

  it('takes in a new target also when the other end has no problem of its own now', () => {
    const j = new Judge();
    j.see(0, { redis: {} });
    j.see(5, { mail: { peer: 'redis' } });
    expect(j.names(j.one)).toEqual(['redis', 'mail']);
  });

  it('stays apart from another one that is connected with it later', () => {
    const j = new Judge();
    j.see(0, { cart: {} });
    j.see(5, { mail: {} });
    j.see(10, { cart: { peer: 'mail' }, mail: { peer: 'cart' } });
    expect(j.all.map(j.names)).toEqual([['cart'], ['mail']]);
    expect(j.pending()).toEqual(['start', 'start']);
  });

  it('does not tell of a target that was in another incident within 24 hours', () => {
    const j = new Judge();
    j.see(0, { gone: { kinds: ['missing'], first: at(-5), last: at(-5) } }, { idle: ['gone'] });
    j.see(5, { redis: {} }, { idle: ['gone'] });
    j.hold(10, 1400, { mail: { peer: 'gone' }, redis: {} }, { idle: ['gone'] });
    // The incident of `gone` ends without it, and with it that of `mail`.
    j.hold(1405, 1435, { redis: {} }, { idle: ['gone'] });
    expect(j.all.map((i) => i.state)).toEqual(['ended', 'active']);
    j.see(1440, { redis: {}, mail: { peer: 'redis' } });
    expect(j.names(j.all[1])).toEqual(['redis', 'mail']);
    expect(j.events.at(-1)).toMatchObject({ kind: 'target', targets: ['service:mail'] });
    expect(j.events.at(-1)?.delivery).toBeUndefined();
    j.see(1445, { redis: {}, mail: { peer: 'redis' } });
    // The target and its kind were new to the first incident, in one message.
    expect(j.pending()).toEqual(['start', 'start', 'target', 'kind']);
  });

  it('tells of a target that joined with too few buckets as soon as it has enough', () => {
    const j = new Judge();
    j.see(0, { redis: {} });
    j.see(5, { redis: {}, mail: { peer: 'redis', buckets: 1 } });
    expect(j.events.at(-1)).toMatchObject({ kind: 'target', delivery: 'held', held: 'short' });
    j.see(10, { redis: {}, mail: { peer: 'redis', buckets: 4 } });
    expect(j.events.at(-1)).toMatchObject({ kind: 'target', targets: ['service:mail'], delivery: 'pending' });
    j.see(15, { redis: {}, mail: { peer: 'redis', buckets: 4 } });
    expect(j.pending()).toEqual(['start', 'target']);
  });
});

describe('new kinds and worse values', () => {
  it('tells of timeouts in an incident of retransmissions once', () => {
    const j = new Judge();
    j.see(0, { cart: {} });
    j.hold(5, 60, { cart: { kinds: ['retrans', 'timeout'] } });
    expect(j.pending()).toEqual(['start', 'kind']);
    expect(j.events[1]).toMatchObject({ at: at(5), kinds: ['timeout'], targets: ['service:cart'] });
    expect(j.one).toMatchObject({ kinds: ['retrans', 'timeout'], toldKinds: ['retrans', 'timeout'], messageAt: at(5) });
  });

  it('tells of a value three times the highest so far, at the earliest an hour after the last message', () => {
    const j = new Judge();
    j.see(0, { cart: { rate: 30 } });
    j.see(5, { cart: { rate: 50 } });
    j.hold(10, 55, { cart: { rate: 160 } });
    expect(j.pending()).toEqual(['start']);
    j.see(60, { cart: { rate: 160 } });
    expect(j.events.at(-1)).toMatchObject({ kind: 'worse', worse: { kind: 'retrans', value: 160, before: 50 }, delivery: 'pending' });
    expect(j.one.peaks).toEqual({ retrans: 160 });
    j.hold(65, 200, { cart: { rate: 170 } });
    expect(j.pending()).toEqual(['start', 'worse']);
  });

  it('is not worse when the value only grows step by step', () => {
    const j = new Judge();
    [30, 60, 100, 170, 300].forEach((rate, i) => j.see(i * 65, { cart: { rate } }));
    expect(j.pending()).toEqual(['start']);
  });

  it('compares each kind with itself', () => {
    const j = new Judge();
    j.see(0, { cart: { kinds: ['retrans', 'timeout'], rate: 300, timeouts: 20 } });
    j.hold(5, 60, { cart: { kinds: ['retrans', 'timeout'], rate: 300, timeouts: 61 } });
    expect(j.events.at(-1)).toMatchObject({ kind: 'worse', worse: { kind: 'timeout', value: 61, before: 20 } });
  });
});

describe('states', () => {
  it('stops after 30 minutes and is the same incident when it comes back', () => {
    const j = new Judge();
    j.see(0, { cart: {} });
    j.hold(5, 25);
    expect(j.one.state).toBe('active');
    j.see(30);
    expect(j.one).toMatchObject({ state: 'stopped', last: at(0), restarts: 0 });
    j.hold(35, 600);
    j.see(605, { cart: {} });
    expect(j.one).toMatchObject({ state: 'active', restarts: 1, last: at(605) });
    expect(j.kinds()).toEqual(['start', 'stop', 'restart']);
    expect(j.pending()).toEqual(['start']);
  });

  it('counts the time without the problem from its last return', () => {
    const j = new Judge();
    j.see(0, { cart: {} });
    j.hold(5, 25);
    j.see(30, { cart: {} });
    j.hold(35, 55);
    expect(j.one).toMatchObject({ state: 'active', restarts: 0 });
  });

  it('keeps the time of the last event while only the traffic of a target is listed', () => {
    const j = new Judge();
    j.see(0, { cart: {} });
    j.see(5, { cart: { warn: true, buckets: 0 } });
    expect(j.one).toMatchObject({ state: 'active', last: at(0) });
  });

  it('is held and brought back by a warning', () => {
    const j = new Judge();
    j.see(0, { cart: {} });
    j.hold(5, 120, { cart: { warn: true } });
    expect(j.one).toMatchObject({ state: 'active', last: at(120) });
    j.hold(125, 200);
    expect(j.one.state).toBe('stopped');
    j.see(205, { cart: { warn: true } });
    expect(j.one).toMatchObject({ state: 'active', restarts: 1 });
  });

  it('ends after 24 hours; the next one is a new incident and counts those of 7 days', () => {
    const j = new Judge();
    j.see(0, { cart: {} });
    j.hold(5, 1435);
    expect(j.one.state).toBe('stopped');
    j.see(1440);
    expect(j.one).toMatchObject({ state: 'ended', outcome: 'quiet', endedAt: at(1440) });
    expect(j.state.open).toEqual([]);
    j.see(1445, { cart: {} });
    expect(j.all.map((i) => [i.state, i.nth])).toEqual([['ended', 1], ['active', 2]]);
    expect(j.pending()).toEqual(['start', 'start']);
  });

  it('counts only the incidents of 7 days', () => {
    const j = new Judge();
    j.see(0, { cart: {} });
    j.hold(5, 1440);
    j.see(8 * 1440, { cart: {} });
    expect(j.all.map((i) => i.nth)).toEqual([1, 1]);
    expect(j.state.targets).toEqual({ 'service:cart': { [j.all[1].id]: at(8 * 1440) } });
  });

  it('counts an incident that started long ago and was there within 7 days', () => {
    const j = new Judge();
    j.hold(0, 10 * 1440, { cart: {} });
    j.hold(10 * 1440 + 5, 11 * 1440);
    j.see(11 * 1440 + 5, { cart: {} });
    expect(j.all.map((i) => [i.state, i.nth])).toEqual([['ended', 1], ['active', 2]]);
  });

  it('says that there is no traffic instead of calling it solved', () => {
    const j = new Judge();
    j.see(0, { cart: { peer: 'redis' }, redis: { peer: 'cart' } });
    j.see(5, {}, { idle: ['cart'] });
    expect(j.one.noTraffic).toBe(false);
    j.hold(10, 60, {}, { idle: ['cart', 'redis'] });
    expect(j.one).toMatchObject({ state: 'stopped', noTraffic: true });
    j.see(65);
    expect(j.one.noTraffic).toBe(false);
  });
});

describe('a missing service', () => {
  it('stays open after it left the list and stops 30 minutes after its traffic is back', () => {
    const j = new Judge();
    j.hold(0, 60, { cart: { kinds: ['missing'], first: at(-5), last: at(-5) } }, { idle: ['cart'] });
    j.hold(65, 600, {}, { idle: ['cart'] });
    expect(j.one).toMatchObject({ state: 'active', noTraffic: true });
    j.hold(605, 625);
    expect(j.one).toMatchObject({ state: 'active', noTraffic: false });
    j.hold(630, 635);
    expect(j.one).toMatchObject({ state: 'stopped', outcome: null });
    expect(j.pending()).toEqual(['start']);
  });

  it('ends as not returned after 24 hours', () => {
    const j = new Judge();
    j.see(0, { cart: { kinds: ['missing'], first: at(-5), last: at(-5) } }, { idle: ['cart'] });
    j.hold(5, 1430, {}, { idle: ['cart'] });
    expect(j.one.state).toBe('active');
    j.see(1435, {}, { idle: ['cart'] });
    expect(j.one).toMatchObject({ state: 'ended', outcome: 'notReturned', endedAt: at(1435), noTraffic: true });
    expect(j.events.at(-1)?.kind).toBe('end');
  });

  it('does not end an incident that has another problem', () => {
    const j = new Judge();
    j.see(0, { cart: { kinds: ['missing'], first: at(-5), last: at(-5) } }, { idle: ['cart'] });
    j.see(5, { mail: { peer: 'cart' } }, { idle: ['cart'] });
    j.hold(10, 1500, { mail: {} }, { idle: ['cart'] });
    expect(j.one).toMatchObject({ state: 'active', outcome: null });
    // From then on it is an incident like any other: the other problem may pause.
    j.hold(1505, 1535, {}, { idle: ['cart'] });
    expect(j.one).toMatchObject({ state: 'stopped', outcome: null });
  });
});

describe('collections that are not whole', () => {
  // Some categories are queried every third time only: their failure is behind two complete collections.
  it('adds no absent time until three collections in a row were complete', () => {
    const j = new Judge();
    j.see(0, { cart: {} });
    for (let m = 5; m <= 300; m += 5) j.see(m, {}, { whole: (m / 5) % 3 });
    expect(j.one.state).toBe('active');
    expect(j.state.open[0].absent).toBe(0);
    j.see(305, {}, { whole: 3 });
    expect(j.state.open[0].absent).toBe(5);
  });

  it('judges a rate always, a missing service after a complete hour and a spike after two', () => {
    const seen = (whole: number) => {
      const j = new Judge();
      j.see(0, { a: { kinds: ['spike'] }, b: { kinds: ['missing'] }, c: { kinds: ['retrans', 'spike'] } }, { whole, idle: ['b'] });
      return j.all.map((i) => [i.targets[0].name, i.kinds]);
    };
    for (const whole of [0, 11]) expect(seen(whole)).toEqual([['c', ['retrans']]]);
    for (const whole of [12, 23]) expect(seen(whole)).toEqual([['b', ['missing']], ['c', ['retrans']]]);
    expect(seen(24)).toEqual([['a', ['spike']], ['b', ['missing']], ['c', ['retrans', 'spike']]]);
  });

  it('does not call a spike over while it cannot be judged', () => {
    const j = new Judge();
    j.see(0, { cart: { kinds: ['spike'] } });
    j.hold(5, 60, { cart: { kinds: ['spike'] } }, { whole: 11 });
    expect(j.one.state).toBe('active');
    expect(j.state.open[0].absent).toBe(0);
    j.hold(65, 90, {}, { whole: 18 });
    expect(j.one.state).toBe('stopped');
  });

  it('changes nothing when the hours cannot be compared or hold nothing', () => {
    for (const more of [{ compared: false }, { observed: false, compared: false }]) {
      const j = new Judge();
      j.see(0, { cart: {} });
      const before = structuredClone(j.state);
      const step = j.see(5, { mail: {} }, more);
      expect(step).toEqual({ state: { ...before, cycleTs: at(5).replace('00Z', '07Z') }, incidents: [], events: [] });
    }
  });

  it('counts a gap of three hours as five minutes', () => {
    const j = new Judge();
    j.see(0, { cart: {} });
    j.see(180);
    expect(j.state.open[0].absent).toBe(5);
    expect(j.one.state).toBe('active');
  });
});

describe('monitors that AWS marks as degraded', () => {
  it('are judged without flows, one incident per monitor', () => {
    const j = new Judge();
    j.health(0, { m1: true, m2: false, m3: true });
    expect(j.all.map((i) => [i.scope, i.kinds, i.told, i.targets[0].key, i.clusters])).toEqual([
      ['health', ['nhi'], true, 'monitor:m1', ['one']], ['health', ['nhi'], true, 'monitor:m3', ['one']]]);
    expect(j.state).toMatchObject({ healthAt: at(0), cycleTs: null });
    j.health(5, { m1: false, m3: true });
    for (let m = 10; m <= 40; m += 5) j.health(m, { m1: false });
    // Nothing was read of m3, so nothing is known about it.
    expect(j.all.map((i) => i.state)).toEqual(['stopped', 'active']);
  });

  it('end a day after the last reading when no value comes any more', () => {
    const j = new Judge();
    j.health(0, { m1: true, m2: true });
    for (let m = 5; m < 24 * 60; m += 5) j.health(m, { m2: true });
    expect(j.all.map((i) => i.state)).toEqual(['active', 'active']);
    j.health(24 * 60, { m2: true });
    expect(j.all[0]).toMatchObject({ state: 'ended', outcome: 'unread', endedAt: at(24 * 60) });
    expect(j.all[1]).toMatchObject({ state: 'active', outcome: null });
    expect(j.events.at(-1)).toEqual({ incident: j.all[0].id, at: at(24 * 60), kind: 'end' });
    expect(j.state.open.map((o) => o.id)).toEqual([j.all[1].id]);
  });

  it('end as any other when the last value was good, however long the gaps are', () => {
    const j = new Judge();
    j.health(0, { m1: true, m2: true });
    // m1 is healthy again, but has a value only now and then.
    for (let m = 5; m < 48 * 60; m += 5) j.health(m, m === 600 || m === 1440 ? { m1: false, m2: true } : { m2: true });
    expect(j.all[0]).toMatchObject({ state: 'active', last: at(0) });
    for (let m = 0; m < 24 * 60; m += 5) j.health(48 * 60 + m, { m1: false, m2: true });
    expect(j.all[0]).toMatchObject({ state: 'ended', outcome: 'quiet' });
  });

  it('and flows leave each other alone', () => {
    const j = new Judge();
    j.health(0, { m1: true });
    j.see(0, { cart: {} });
    j.hold(5, 60);
    expect(j.all.map((i) => i.state)).toEqual(['active', 'stopped']);
    for (let m = 5; m <= 60; m += 5) j.health(m, { m1: true });
    expect(j.all.map((i) => i.state)).toEqual(['active', 'stopped']);
  });
});

describe('judging again', () => {
  it('gives the same ids and does not touch its input', () => {
    const j = new Judge();
    j.see(0, { cart: {} });
    const [state, open] = [structuredClone(j.state), structuredClone(j.all)];
    const input = { at: at(5), cycleTs: at(5), whole: 24, compared: true, observed: true, observations: [entry('cart', 5, { rate: 99 }), entry('mail', 5)],
      bytes: () => 1, figures: () => FIGURES };
    const first = judgeFlows(state, open, input);
    expect(judgeFlows(state, open, input)).toEqual(first);
    expect(state).toEqual(j.state);
    expect(open).toEqual(j.all);
  });

  it('builds an id from the start in UTC and the first target', () => {
    expect(incidentId('2026-12-31T04:05:00Z', 'service:shop/cart')).toMatch(/^20261231-0405-[0-9a-z]{4}$/);
    expect(incidentId('2026-12-31T04:05:00Z', 'service:shop/cart')).not.toBe(incidentId('2026-12-31T04:05:00Z', 'service:shop/mail'));
  });

  it('reports only the incidents that changed', () => {
    const j = new Judge();
    j.see(0, { cart: {}, mail: {} });
    expect(j.see(5, { cart: {} }).incidents.map(j.names)).toEqual([['cart']]);
  });
});

describe('what an event says', () => {
  it('carries the highest value of its targets and the threshold', () => {
    const j = new Judge();
    j.see(0, { a: { rate: 30, peer: 'b' }, b: { rate: 63, peer: 'a' } });
    expect(j.events[0]).toMatchObject({ kind: 'start', rates: { retrans: { value: 63, bar: 10 } } });
    j.see(5, { a: { rate: 30, peer: 'b' }, b: { rate: 63, peer: 'a' }, c: { rate: 41, peer: 'b' } });
    expect(j.events[1]).toMatchObject({ kind: 'target', targets: ['service:c'], rates: { retrans: { value: 41, bar: 10 } } });
    j.see(10, { a: { kinds: ['retrans', 'timeout'], rate: 30, timeouts: 22, peer: 'b' } });
    expect(j.events[2]).toMatchObject({ kind: 'kind', kinds: ['timeout'] });
    expect(j.events[2].rates).toEqual({ timeout: { value: 22, bar: 5 } });
    j.see(80, { a: { rate: 200, peer: 'b' } });
    expect(j.events.at(-1)).toMatchObject({ kind: 'worse', rates: { retrans: { value: 200, bar: 10 } }, worse: { before: 63 } });
  });

  it('has none for a missing service', () => {
    const j = new Judge();
    j.see(0, { a: { kinds: ['missing'] } }, { idle: ['a'] });
    expect(j.events[0]).toMatchObject({ kind: 'start', kinds: ['missing'] });
    expect(j.events[0].rates).toEqual({});
  });

  it('can be told apart from another one of the same kind at the same time', () => {
    const j = new Judge();
    j.see(0, { a: { kinds: ['retrans', 'timeout'], rate: 30, timeouts: 20 } });
    j.see(70, { a: { kinds: ['retrans', 'timeout'], rate: 300, timeouts: 200 } });
    const worse = j.events.filter((e) => e.kind === 'worse');
    expect(worse.map((e) => [e.at, e.kinds, e.seq])).toEqual([[at(70), ['retrans'], undefined], [at(70), ['timeout'], 2]]);
  });
});
