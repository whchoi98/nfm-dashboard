import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '../../app/src/lib/incidents/text';
import type { Incident } from '../../app/src/lib/incidents/types';
import type { EndpointInfo, FlowEdge } from '../../app/src/lib/types';
import { MemoryStore } from './memory-store';
import { look, run, type Deps } from './run';

const MIN = 60_000;
/** 14:00 in Korea. */
const T0 = Date.parse('2026-12-31T05:00:00Z');
const bucketAt = (ms: number) => new Date(Math.floor(ms / (5 * MIN)) * 5 * MIN).toISOString().replace('.000Z', 'Z');

const isThird = (ms: number) => Math.floor(ms / (5 * MIN)) % 3 === 0;

const svc = (name: string): EndpointInfo => ({ podNamespace: 'shop', serviceName: name, instanceId: `i-${name}`, az: 'az-a', vpcId: 'vpc-1' });
const flow = (metric: FlowEdge['metric'], a: string, b: string, bucket: string, value: number): FlowEdge => ({
  edgeHash: `${a} ${b}`, monitor: 'nfm-eks-one', metric, category: 'INTRA_AZ', bucket, value, unit: '', a: svc(a), b: svc(b), targetPort: 80,
});

/** A small world with a clock: pairs of services with steady traffic, and retransmissions in some buckets. */
class World {
  time = T0;
  sending = true;
  store = new MemoryStore();
  pairs: [string, string][] = [['cart', 'redis']];
  bad = new Set<string>();
  /** Two hours without a failure before the first judgement. */
  cycles = Array.from({ length: 24 }, (_, i) => ({ cycleTs: new Date(T0 - (23 - i) * 5 * MIN + 12_345).toISOString(), failed: 0 }));
  /** Two services of a category that is queried every third time only, until its query fails. */
  rare = { pair: ['mail', 'smtp'], until: 0 };
  monitors: Record<string, number> = { 'nfm-eks-one': 0 };
  sent: Message[] = [];
  lines: string[] = [];
  steps: string[] = [];
  buckets: string[] = [];
  copies = 1;
  /** Buckets of which only the monitor of all VPCs has the flows, as the query of the cluster failed. */
  lost = new Set<string>();
  signals: AbortSignal[] = [];
  /** What a test replaces. */
  publish: Deps['publish'] = async (message) => { this.sent.push(message); };
  analyze: Deps['analyze'] = async () => ({ ko: '노드 한 대에 몰려 있습니다.', en: 'On one node.' });
  beforeFlows = () => {};
  health: Deps['health'] = async () => this.monitors;

  deps(): Deps {
    const step = <A extends unknown[], R>(name: string, fn: (...args: A) => R) => (...args: A): R => { this.steps.push(name); return fn(...args); };
    const store = this.store;
    const clusterOf = (m: string) => (m === 'nfm-eks-one' ? 'one' : null);
    return {
      now: () => this.time, sending: this.sending, appUrl: 'https://nfm.example.com', clusterOf,
      history: step('history', async () => this.cycles.map(({ cycleTs, failed }) => ({ cycleTs, stats: { started: 9, succeeded: 9 - failed, failed, throttled: 0, rows: 1 } }))),
      look: step('look', (cycleTs: string) => look(cycleTs, async (bucket) => {
        this.buckets.push(bucket);
        this.beforeFlows();
        const once = this.pairs.flatMap(([a, b]) => [
          flow('DATA_TRANSFERRED', a, b, bucket, 1e9 / 12), ...(this.bad.has(bucket) ? [flow('RETRANSMISSIONS', a, b, bucket, 20)] : [])]);
        if (isThird(Date.parse(bucket)) && Date.parse(bucket) < this.rare.until) once.push(flow('DATA_TRANSFERRED', this.rare.pair[0], this.rare.pair[1], bucket, 1e9));
        const copies = Array.from({ length: this.copies }, (_, i) => once.map((f) => ({ ...f, monitor: i ? 'nfm-vpc-all' : f.monitor })));
        return (this.lost.has(bucket) ? copies.slice(1) : copies).flat();
      }, clusterOf)),
      health: step('health', () => this.health()),
      analyze: step('analyze', (incident: Incident, signal: AbortSignal) => { this.signals.push(signal); return this.analyze(incident, signal); }),
      publish: step('publish', (message: Message, signal: AbortSignal) => this.publish(message, signal)),
      write: step('metrics', (line: string) => { this.lines.push(line); }),
      store: {
        readJudge: step('read', () => store.readJudge()), readIncidents: (ids) => store.readIncidents(ids), readEvents: (refs) => store.readEvents(refs),
        listIncidents: (which) => store.listIncidents(which), commit: step('commit', (prev, next) => store.commit(prev, next)),
        delivered: step('delivered', (prev, index, at) => store.delivered(prev, index, at)),
        withheld: step('withheld', (prev, index, why) => store.withheld(prev, index, why)),
        setAnalysis: (id, analysis) => store.setAnalysis(id, analysis),
      },
    };
  }

  /** A collection that started a few seconds after its bucket. */
  collect(failed = 0) { this.cycles.push({ cycleTs: new Date(Math.floor(this.time / (5 * MIN)) * 5 * MIN + 12_345).toISOString(), failed }); }
  run() {
    this.steps = [];
    this.buckets = [];
    this.lines = [];
    return run(this.deps());
  }
  /** Lets time pass, five minutes and one collection at a time. */
  async cycle(times = 1, failed = 0) {
    for (let i = 0; i < times; i++) {
      this.time += 5 * MIN;
      this.collect(failed);
      await this.run();
    }
  }
  /** Retransmissions in the newest three buckets, not yet collected. */
  breaks() { for (let i = -1; i < 2; i++) this.bad.add(bucketAt(this.time + i * 5 * MIN)); }
  metrics() { return this.lines.map((l) => JSON.parse(l) as Record<string, number>).at(-1); }
  incident() { return [...this.store.incidents.values()][0]; }
  events(kind?: string) { return [...this.store.events.values()].filter((e) => !kind || e.kind === kind); }
}

let w: World;
let warnings: string[];
beforeEach(async () => {
  warnings = [];
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation((line) => { warnings.push(String(line)); });
  w = new World();
  // What began before the first judgement with sending switched on is not told.
  await w.cycle(4);
  w.breaks();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('a new collection', () => {
  it('is judged once: stored, analysed, sent', async () => {
    await w.cycle();
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0].subject).toBe('[NFM 위험] shop/cart 재전송 증가');
    expect(w.sent[0].body).toContain('AI 1차 분석\n노드 한 대에 몰려 있습니다.');
    expect(w.sent[0].body).toContain(`https://nfm.example.com/incidents?id=${w.incident().id}`);
    const sentAt = new Date(w.time).toISOString();
    expect(w.incident()).toMatchObject({ state: 'active', sentAt, clusters: ['one'], analysis: { en: 'On one node.', at: sentAt } });
    expect(w.events('start')).toMatchObject([{ delivery: 'sent', sentAt }]);
    expect(w.store.state).toMatchObject({ cycleTs: w.cycles.at(-1)!.cycleTs, outbox: [], lastMessageAt: sentAt });

    const { rev } = w.store.state;
    w.time += MIN;
    await w.run();
    expect(w.steps).toEqual(['read', 'history', 'metrics']);
    expect(w.store.state.rev).toBe(rev);
    expect(w.sent).toHaveLength(1);
  });

  it('names a service with its cluster once a second one is collected', async () => {
    vi.stubEnv('MONITORS', 'nfm-eks-one=one,nfm-eks-two=two,nfm-vpc-all=');
    await w.cycle();
    expect(w.incident().targets.map((x) => x.key).sort()).toEqual(['service:shop/cart@one', 'service:shop/redis@one']);
    expect(w.incident().clusters).toEqual(['one']);
  });

  it('misses no service of a cluster whose query failed for one bucket', async () => {
    vi.stubEnv('MONITORS', 'nfm-eks-one=one,nfm-eks-two=two,nfm-vpc-all=');
    w.bad.clear();
    w.copies = 2;
    w.time += 5 * MIN;
    w.lost.add(bucketAt(w.time));
    w.collect(1);
    await w.run();
    // Two hours, until the bucket has left the windows.
    await w.cycle(25);
    expect(w.events()).toEqual([]);
  });

  it('is stored before anybody hears of it, and the metrics come last', async () => {
    await w.cycle();
    // The second commit is that of the health.
    expect(w.steps).toEqual(['read', 'history', 'look', 'commit', 'health', 'commit', 'analyze', 'publish', 'delivered', 'metrics']);
  });

  it('is judged by its own buckets, not by those of the clock', async () => {
    w.time += 5 * MIN;
    w.collect();
    const newest = bucketAt(w.time);
    w.time += 7 * MIN;
    await w.run();
    expect(w.buckets).toHaveLength(24);
    expect([...w.buckets].sort().at(-1)).toBe(newest);
    expect(new Set(w.buckets).size).toBe(24);
    expect(w.incident().last).toBe(newest);
  });

  it('counts a flow once that two monitors report', async () => {
    w.copies = 2;
    await w.cycle();
    expect(w.incident().figures!.targets[0].now).toMatchObject({ retrans: 60, buckets: 3 });
  });

  it('with a failed query does not bring an incident closer to its end', async () => {
    await w.cycle();
    w.bad.clear();
    await w.cycle(1, 2);
    expect(w.store.state.open[0].absent).toBe(0);
    // The next two do not say whether the query that failed works again.
    await w.cycle(2);
    expect(w.store.state.open[0].absent).toBe(0);
    await w.cycle();
    expect(w.store.state.open[0].absent).toBe(5);
  });

  it('does not tell that services are gone whose category cannot be queried', async () => {
    w.bad.clear();
    w.rare.until = w.time + 60 * MIN;
    await w.cycle(11);
    for (let i = 0; i < 36; i++) await w.cycle(1, isThird(w.time + 5 * MIN) ? 4 : 0);
    expect(w.sent).toEqual([]);
    expect(w.store.incidents.size).toBe(0);
    // This is what the operators hear instead.
    expect(w.metrics()!.MinutesSinceCompleteCollection).toBeGreaterThan(25);
  });

  it('tells it when every query works', async () => {
    w.bad.clear();
    w.rare.until = w.time + 60 * MIN;
    await w.cycle(11 + 36);
    expect([...w.store.incidents.values()].map((i) => i.kinds)).toContainEqual(['missing']);
    expect(w.sent.length).toBeGreaterThan(0);
  });
});

describe('a message', () => {
  it('waits when it cannot be sent, and goes out once with the analysis it had', async () => {
    w.publish = async () => { throw new Error('SNS is away'); };
    const analyses = vi.fn(w.analyze);
    w.analyze = analyses;
    await w.cycle();
    expect(w.sent).toHaveLength(0);
    expect(w.store.state.outbox).toHaveLength(1);
    expect(w.events('start')).toMatchObject([{ delivery: 'pending' }]);
    expect(warnings.join()).toContain('message_not_sent');

    w.publish = async (m) => { w.sent.push(m); };
    w.time += MIN;
    await w.run();
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0].body).toContain('AI 1차 분석');
    expect(analyses).toHaveBeenCalledTimes(1);
    expect(w.store.state.outbox).toEqual([]);
    w.time += MIN;
    await w.run();
    expect(w.sent).toHaveLength(1);
  });

  it('that waits goes out before anything is read, so that a failure there does not hold it back', async () => {
    w.publish = async () => { throw new Error('SNS is away'); };
    await w.cycle();
    w.publish = async (m) => { w.sent.push(m); };
    w.beforeFlows = () => { throw new Error('no flows'); };
    w.time += 5 * MIN;
    w.collect();
    await expect(w.run()).rejects.toThrow('no flows');
    expect(w.steps).toEqual(['read', 'publish', 'delivered', 'history', 'look']);
    expect(w.sent).toHaveLength(1);
  });

  describe('that SNS refuses for what is in it', () => {
    const refused = () => Object.assign(new Error('Invalid parameter: Subject'), { name: 'InvalidParameterException' });
    beforeEach(async () => {
      w.publish = async () => { throw refused(); };
      await w.cycle();
      w.publish = async (m) => { if (m.subject.includes('cart')) throw refused(); w.sent.push(m); };
    });
    const another = async () => {
      w.pairs = [['cart', 'redis'], ['mail', 'smtp']];
      // The first pair goes on, and the other one is new.
      w.bad.add(bucketAt(w.time + 5 * MIN));
      await w.cycle();
    };

    it('does not hold back the messages after it, and still counts as waiting', async () => {
      await another();
      expect(w.sent.map((m) => m.subject)).toEqual([expect.stringContaining('mail')]);
      expect(w.steps.filter((s) => s === 'publish')).toHaveLength(2);
      expect(w.store.state.outbox).toHaveLength(1);
      // The alarm on this number is how somebody hears of it.
      expect(w.metrics()).toMatchObject({ MinutesOldestWaitingMessage: 5 });
      expect(warnings.join()).toContain('InvalidParameterException');
    });

    it('goes out once it is accepted', async () => {
      w.publish = async (m) => { w.sent.push(m); };
      w.time += MIN;
      await w.run();
      expect(w.sent).toHaveLength(1);
      expect(w.store.state.outbox).toEqual([]);
    });

    it('is given up after a day, and the incident says why', async () => {
      w.time += 24 * 60 * MIN - 1;
      await w.run();
      expect(w.store.state.outbox.filter((o) => o.kind === 'events')).toHaveLength(1);
      w.time += 1;
      await w.run();
      expect(w.store.state.outbox.filter((o) => o.kind === 'events')).toEqual([]);
      expect(w.events('start')).toMatchObject([{ delivery: 'held', held: 'refused' }]);
      expect(w.incident()).toMatchObject({ sentAt: null, held: 'refused' });
    });
  });

  it('is tried once in a run, and what cannot be sent does not stop the judging', async () => {
    w.publish = async () => { throw new Error('SNS is away'); };
    await w.cycle();
    await w.cycle();
    expect(w.steps.filter((s) => s === 'publish')).toHaveLength(1);
    expect(w.store.state.cycleTs).toBe(w.cycles.at(-1)!.cycleTs);
    expect(w.metrics()).toMatchObject({ MinutesOldestWaitingMessage: 5 });
  });

  it('that SNS never answers does not stop the judging', async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    w.publish = (_, signal) => { signals.push(signal); return new Promise(() => {}); };
    let done = w.cycle();
    await vi.advanceTimersByTimeAsync(15_000);
    await done;
    expect(signals.map((s) => s.aborted)).toEqual([true]);
    expect(w.store.state.outbox).toHaveLength(1);
    expect(w.metrics()).toBeDefined();

    done = w.cycle();
    await vi.advanceTimersByTimeAsync(15_000);
    await done;
    expect(signals).toHaveLength(2);
    expect(w.store.state.cycleTs).toBe(w.cycles.at(-1)!.cycleTs);
    expect(w.metrics()).toMatchObject({ MinutesOldestWaitingMessage: 5 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('goes out without an analysis when the model does not answer within 25 seconds', async () => {
    vi.useFakeTimers();
    w.analyze = () => new Promise(() => {});
    const done = w.cycle();
    await vi.advanceTimersByTimeAsync(24_990);
    expect(w.sent).toHaveLength(0);
    expect(w.signals[0].aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(10);
    await done;
    expect(w.signals[0].aborted).toBe(true);
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0].body).not.toContain('AI 1차 분석');
    expect(w.incident().analysis).toBeNull();
  });

  it('does not wait for the 25 seconds when the model answers', async () => {
    vi.useFakeTimers();
    await w.cycle();
    expect(w.sent).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('gets no analysis any more after two minutes', async () => {
    w.publish = async () => { throw new Error('SNS is away'); };
    w.analyze = async () => null;
    await w.cycle();
    w.publish = async (m) => { w.sent.push(m); };
    w.time += 2 * MIN + 1;
    await w.run();
    expect(w.steps).not.toContain('analyze');
    expect(w.sent).toHaveLength(1);
  });

  it('about seven problems has five analyses', async () => {
    w.pairs = 'abcdefg'.split('').map((x) => [`${x}1`, `${x}2`]);
    await w.cycle();
    expect(w.steps.filter((s) => s === 'analyze')).toHaveLength(5);
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0].body.match(/AI 1차 분석/g)).toHaveLength(5);
    expect(w.sent[0].body).toContain('7. ');
  });

  it('about a problem that was only recorded until now has one', async () => {
    w.bad.clear();
    w.bad.add(bucketAt(w.time + 5 * MIN));
    w.pairs = [['cart', 'redis']];
    w.bad.add(bucketAt(w.time));
    await w.cycle();
    expect(w.incident()).toMatchObject({ told: false, held: 'short', analysis: null });
    w.bad.add(bucketAt(w.time + 5 * MIN));
    await w.cycle();
    expect(w.events('raised')).toMatchObject([{ delivery: 'sent' }]);
    expect(w.sent[0].body).toContain('AI 1차 분석');
  });

  it('about a problem that somebody marked as known is not sent', async () => {
    w.store.known = ['cart', 'redis'].map((x) => ({ target: `service:shop/${x}`, kind: 'retrans', until: '2027-01-09T00:00:00Z', by: 'kim' }));
    await w.cycle();
    expect(w.sent).toEqual([]);
    expect(w.events('start')).toMatchObject([{ delivery: 'held', held: 'known' }]);
  });

  it('about a change of an incident has no analysis', async () => {
    w.analyze = async () => null;
    await w.cycle();
    w.pairs.push(['cart', 'search']);
    await w.cycle();
    expect(w.sent).toHaveLength(2);
    expect(w.events('target')).toMatchObject([{ delivery: 'sent' }]);
    expect(w.steps).not.toContain('analyze');
  });

  it('is not lost when the analysis cannot be stored', async () => {
    w.store.setAnalysis = async () => { throw new Error('throttled'); };
    await w.cycle();
    expect(w.sent).toHaveLength(1);
  });
});

describe('sending switched off', () => {
  it('keeps the reason and sends nothing', async () => {
    w.sending = false;
    await w.cycle();
    expect(w.steps).not.toContain('publish');
    expect(w.steps).not.toContain('analyze');
    expect(w.events('start')).toMatchObject([{ delivery: 'held', held: 'off' }]);
    expect(w.metrics()).toMatchObject({ MinutesOldestWaitingMessage: 0 });
  });

  it('closes what still waits, so that it does not go out later', async () => {
    w.publish = async () => { throw new Error('SNS is away'); };
    await w.cycle();
    w.sending = false;
    w.time += MIN;
    await w.run();
    expect(w.store.state.outbox).toEqual([]);
    expect(w.events('start')).toMatchObject([{ delivery: 'held', held: 'off' }]);
    expect(w.incident()).toMatchObject({ held: 'off', sentAt: null });
  });
});

describe('the health of the monitors', () => {
  it('is read every five minutes and told', async () => {
    w.bad.clear();
    w.monitors = { 'nfm-eks-one': 1, 'nfm-vpc-all': 0 };
    await w.cycle();
    expect(w.incident()).toMatchObject({ scope: 'health', kinds: ['nhi'], state: 'active', clusters: ['one'] });
    expect(w.incident().targets).toMatchObject([{ key: 'monitor:nfm-eks-one' }]);
    expect(w.sent).toHaveLength(1);
    for (const [minutes, read] of [[1, false], [3, false], [1, true]] as const) {
      w.time += minutes * MIN;
      await w.run();
      expect(w.steps.includes('health')).toBe(read);
    }
  });

  it('is read by a run that starts a few seconds early', async () => {
    w.time += 5 * MIN - 20_000;
    await w.run();
    expect(w.steps).toContain('health');
  });

  it('does not depend on the collection', async () => {
    w.monitors = { 'nfm-eks-one': 1 };
    w.time += 30 * MIN;
    await w.run();
    expect(w.sent).toHaveLength(1);
    expect(w.metrics()).toMatchObject({ MinutesSinceCompleteCollection: expect.closeTo(29.8, 1) });
  });

  it('that cannot be read stops nothing else', async () => {
    const { healthAt } = w.store.state;
    w.health = async () => { throw new Error('CloudWatch is away'); };
    await w.cycle();
    expect(w.sent).toHaveLength(1);
    expect(w.store.state.healthAt).toBe(healthAt);
    expect(w.metrics()).toBeDefined();
    expect(warnings.join()).toContain('health_not_read');
  });

  it('says nothing about a monitor without a value', async () => {
    w.bad.clear();
    w.monitors = { 'nfm-eks-one': 1 };
    await w.cycle();
    w.monitors = {};
    await w.cycle(8);
    expect(w.incident().state).toBe('active');
  });
});

describe('the daily summary', () => {
  /** Until the next collection is that of 09:00 in Korea. */
  const toNine = () => w.cycle((Date.parse('2027-01-01T00:00:00Z') - w.time) / (5 * MIN) - 1);

  it('goes out once in the morning', async () => {
    await w.cycle();
    w.store.owners.set(w.incident().id, 'kim');
    // It keeps happening.
    for (let t = w.time; t < w.time + 20 * 60 * MIN; t += 5 * MIN) w.bad.add(bucketAt(t));
    await toNine();
    expect(w.sent).toHaveLength(1);
    await w.cycle();
    expect(new Date(w.time).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(w.sent).toHaveLength(2);
    expect(w.sent[1].subject).toContain('2027-01-01');
    expect(w.sent[1].body).toContain('kim');
    await w.cycle(3);
    expect(w.sent).toHaveLength(2);
  });

  it('is left out when there is nothing to list', async () => {
    w.bad.clear();
    await w.cycle();
    await toNine();
    await w.cycle();
    expect(w.sent).toHaveLength(0);
    expect(w.store.state).toMatchObject({ outbox: [], summaryDay: '2027-01-01', lastMessageAt: null });
  });

  it('that could not be sent is written again, with what is true then', async () => {
    await w.cycle();
    await toNine();
    w.publish = async () => { throw new Error('SNS is away'); };
    await w.cycle();
    expect(w.store.state.outbox).toMatchObject([{ kind: 'summary' }]);
    w.publish = async (m) => { w.sent.push(m); };
    w.store.owners.set(w.incident().id, 'lee');
    w.time += MIN;
    await w.run();
    expect(w.sent).toHaveLength(2);
    expect(w.sent[1].body).toContain('lee');
    // The data is of nine o'clock, the mail of a minute later.
    expect(w.sent[1].body).toContain('2027-01-01 09:00');
  });

  it('names what ended since the last one, and only counts what is known', async () => {
    await w.cycle();
    const [first] = w.store.incidents.values();
    const target = { ...first.targets[0], key: 'service:shop/old', name: 'shop/old' };
    w.store.incidents.set('old', { ...first, id: 'old', targets: [target], state: 'ended', outcome: 'quiet', endedAt: '2026-12-31T14:00:00Z' });
    w.store.known = first.targets.map((x) => ({ target: x.key, kind: 'retrans', until: '2027-01-09T00:00:00Z', by: 'kim' }));
    await toNine();
    await w.cycle();
    expect(w.sent[1].body).toContain('- shop/old');
    expect(w.sent[1].body).not.toContain('shop/cart');
  });
});

describe('the end of a run', () => {
  it('writes how old the last complete collection is', async () => {
    await w.cycle(1, 1);
    w.time += 2 * MIN;
    await w.run();
    // The complete one is of the beginning, seven minutes ago less twelve seconds.
    expect(w.metrics()).toEqual({
      _aws: { Timestamp: w.time, CloudWatchMetrics: [{ Namespace: 'NfmDashboard', Dimensions: [[]],
        Metrics: [{ Name: 'MinutesSinceCompleteCollection' }, { Name: 'MinutesOldestWaitingMessage' }] }] },
      MinutesSinceCompleteCollection: 6.8, MinutesOldestWaitingMessage: 0,
    });
    expect(w.lines).toHaveLength(1);
  });

  it('one failed collection is no alarm, one in three is', async () => {
    const highest = async (cycles: number, fails: (i: number) => boolean) => {
      const ages: number[] = [];
      for (let i = 0; i < cycles; i++) {
        // A collection is stored a good minute after it started.
        for (let m = 0; m < 5; m++) {
          w.time += MIN;
          if (m === 1) w.collect(fails(i) ? 1 : 0);
          await w.run();
          ages.push(w.metrics()!.MinutesSinceCompleteCollection);
        }
      }
      return Math.max(...ages);
    };
    expect(await highest(8, () => false)).toBeLessThan(7);
    expect(await highest(8, (i) => i === 1)).toBeLessThan(23);
    expect(await highest(9, (i) => i % 3 === 1)).toBeGreaterThan(25);
  });

  it('a collection in which every query failed is not complete, and none at all counts as two hours', async () => {
    w.cycles = [];
    await w.run();
    expect(w.metrics()).toMatchObject({ MinutesSinceCompleteCollection: 120 });
    w.cycles = [{ cycleTs: new Date(w.time).toISOString(), failed: 9 }];
    await w.run();
    expect(w.metrics()).toMatchObject({ MinutesSinceCompleteCollection: 120 });
  });

  it('writes no metric when the run failed: a missing one raises the alarm', async () => {
    w.beforeFlows = () => { throw new Error('no flows'); };
    const before = w.store.state;
    await expect(w.cycle()).rejects.toThrow('no flows');
    expect(w.lines).toEqual([]);
    expect(w.store.state).toBe(before);
  });

  it('stops without a word when somebody else judged at the same time', async () => {
    w.beforeFlows = () => { w.store.state = { ...w.store.state, rev: 99 }; };
    w.time += 5 * MIN;
    w.collect();
    await expect(w.run()).resolves.toBe('conflict');
    expect(w.sent).toEqual([]);
    expect(w.lines).toEqual([]);
    expect(w.store.incidents.size).toBe(0);
  });
});
