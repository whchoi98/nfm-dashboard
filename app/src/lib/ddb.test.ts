import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { recentBuckets, queryPodFlows, queryEdgeSeries, getFlowsWindow, getFlowsWindowPair,
  flowsCacheSize, ddbRequests, ddbSocketAgent, getTopology, getDns, getCollectionHistory, mapPool,
  cachedLens, lensCacheKey, windowPlan, windowPairPlan, isFlowsWindowCached } from './ddb';
import { resetFlowParts } from './flow-parts';
import type { FlowEdge } from './types';

const ddbMock = mockClient(DynamoDBDocumentClient);

// The parts outlive a window on purpose (flow-parts.test.ts); here every test starts without them.
beforeEach(() => { ddbMock.reset(); resetFlowParts(); });
afterEach(() => { vi.useRealTimers(); });

describe('recentBuckets', () => {
  it('returns n descending ISO strings on the 5-min grid in collector format', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T11:47:33.123Z'));
    expect(recentBuckets(3)).toEqual([
      '2026-07-08T11:45:00Z',
      '2026-07-08T11:40:00Z',
      '2026-07-08T11:35:00Z',
    ]);
  });

  it('emits exact grid boundary when now is on the boundary', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T12:00:00.000Z'));
    expect(recentBuckets(1)).toEqual(['2026-07-08T12:00:00Z']);
  });
});

describe('queryPodFlows', () => {
  const item = (edgeHash: string, bucket: string) => ({
    pk: `FLOW#${bucket}#nfm-eks-demo`,
    sk: `DATA_TRANSFERRED#INTRA_AZ#${edgeHash}`,
    edgeHash, bucket, monitor: 'nfm-eks-demo',
    metric: 'DATA_TRANSFERRED', category: 'INTRA_AZ', value: 1, unit: 'Bytes',
    a: { podName: 'api-1', podNamespace: 'shop' }, b: {}, traversedConstructs: [],
  });

  it('queries GSI1 and GSI2, merges, dedupes and sorts by bucket desc', async () => {
    const a = item('aaa', '2026-07-08T11:40:00Z');
    const b = item('bbb', '2026-07-08T11:45:00Z');
    const c = item('ccc', '2026-07-08T11:35:00Z');
    ddbMock.on(QueryCommand).callsFake((input) => {
      if (input.IndexName === 'GSI1') return { Items: [a, b] };
      if (input.IndexName === 'GSI2') return { Items: [b, c] }; // b duplicated across GSIs
      throw new Error(`unexpected index ${input.IndexName}`);
    });

    const flows = await queryPodFlows('shop', 'api-1', 10);

    const calls = ddbMock.commandCalls(QueryCommand);
    expect(calls).toHaveLength(2);
    const indexes = calls.map((call) => call.args[0].input.IndexName).sort();
    expect(indexes).toEqual(['GSI1', 'GSI2']);
    for (const call of calls) {
      const input = call.args[0].input;
      expect(Object.values(input.ExpressionAttributeValues ?? {})).toContain('POD#shop/api-1');
    }
    expect(flows).toHaveLength(3); // deduped: a, b, c
    expect(flows.map((f) => f.edgeHash)).toEqual(['bbb', 'aaa', 'ccc']); // bucket desc
  });

  it('slices to the requested limit after merging', async () => {
    const a = item('aaa', '2026-07-08T11:40:00Z');
    const b = item('bbb', '2026-07-08T11:45:00Z');
    const c = item('ccc', '2026-07-08T11:35:00Z');
    ddbMock.on(QueryCommand).callsFake((input) =>
      input.IndexName === 'GSI1' ? { Items: [a, b] } : { Items: [c] });
    const flows = await queryPodFlows('shop', 'api-1', 2);
    expect(flows.map((f) => f.edgeHash)).toEqual(['bbb', 'aaa']);
  });
});

describe('getFlowsWindow', () => {
  const prevMonitors = process.env.MONITORS;
  beforeEach(() => { process.env.MONITORS = 'nfm-eks-demo=eks-demo'; });
  afterEach(() => {
    if (prevMonitors === undefined) delete process.env.MONITORS;
    else process.env.MONITORS = prevMonitors;
  });

  it('queries each of the n recent buckets and concats the flows', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T11:47:33.123Z'));
    ddbMock.on(QueryCommand).callsFake((input) => {
      const pk = (input.ExpressionAttributeValues ?? {})[':pk'] as string;
      return { Items: [{ edgeHash: `e-${pk}`, bucket: pk.split('#')[1], monitor: 'nfm-eks-demo' }] };
    });

    const flows = await getFlowsWindow(3);

    const calls = ddbMock.commandCalls(QueryCommand);
    expect(calls).toHaveLength(3);
    const pks = calls.map((c) => (c.args[0].input.ExpressionAttributeValues ?? {})[':pk']).sort();
    expect(pks).toEqual([
      'FLOW#2026-07-08T11:35:00Z#nfm-eks-demo',
      'FLOW#2026-07-08T11:40:00Z#nfm-eks-demo',
      'FLOW#2026-07-08T11:45:00Z#nfm-eks-demo',
    ]);
    expect(flows).toHaveLength(3); // 1 flow per bucket, concatenated
  });
});

describe('getFlowsWindow in-flight cache', () => {
  const prevMonitors = process.env.MONITORS;
  beforeEach(() => { process.env.MONITORS = 'nfm-eks-demo=eks-demo'; });
  afterEach(() => {
    if (prevMonitors === undefined) delete process.env.MONITORS;
    else process.env.MONITORS = prevMonitors;
  });

  // The cache is module-level state: each test pins a fake system time in a
  // LATER 5-min bucket than every earlier test's (monotonic file order), so the
  // version sweep drops prior tests' entries — and the 15s cycle-probe memo
  // (keyed on Date.now deltas) can never leak backwards.
  const flowItem = (pk: string) =>
    ({ edgeHash: `e-${pk}`, bucket: pk.split('#')[1], monitor: 'nfm-eks-demo' });

  it('issues the underlying bucket queries once for concurrent identical calls within the TTL', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T13:00:00.000Z'));
    ddbMock.on(QueryCommand).callsFake((input) =>
      ({ Items: [flowItem((input.ExpressionAttributeValues ?? {})[':pk'] as string)] }));

    const [a, b] = await Promise.all([getFlowsWindow(12), getFlowsWindow(12)]);

    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(12); // 12 buckets x 1 monitor, ONCE
    expect(a).toHaveLength(12);
    expect(b).toEqual(a);

    await getFlowsWindow(12); // still within TTL → served from cache, no new queries
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(12);
  });

  it('stays cached across time within one cycle+bucket, re-queries when the boundary rolls', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T14:00:00.000Z'));
    ddbMock.on(QueryCommand).resolves({ Items: [] });

    await getFlowsWindow(12);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(12);

    // Collector data only changes per cycle, so mere time passage (well past
    // the old 10s TTL) within the same bucket+cycle must NOT refetch.
    vi.setSystemTime(new Date('2026-07-08T14:00:20.000Z'));
    await getFlowsWindow(12);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(12);

    // The 5-min grid rolled — the window's bucket list itself shifted. Only the
    // three newest buckets can differ from what is in memory.
    vi.setSystemTime(new Date('2026-07-08T14:05:00.001Z'));
    await getFlowsWindow(12);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(15);
  });

  it('does not cache a rejected fetch (next call within TTL re-queries)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T15:00:00.000Z'));
    ddbMock.on(QueryCommand).rejectsOnce(new Error('boom')).resolves({ Items: [] });

    await expect(getFlowsWindow(12)).rejects.toThrow('boom');

    // Same instant (within TTL) — the rejected promise must have been evicted.
    const flows = await getFlowsWindow(12);
    expect(flows).toEqual([]);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(13); // the failed bucket once more
  });
});

describe('getDns', () => {
  it('returns the dns attribute of DNS#latest/all when present', async () => {
    const dns = { enabled: true, topDomains: [{ name: 'a.svc.cluster.local', count: 3, internal: true }],
      failures: [], latency: { p50: 1, p90: 2, p95: 3, max: 4, count: 5 }, queryTypes: [],
      resolution: { nodes: [], links: [] }, nameFlow: [] };
    ddbMock.on(GetCommand).resolves({ Item: { pk: 'DNS#latest', sk: 'all', dns } });

    await expect(getDns()).resolves.toEqual({ ...dns, cycleTs: null });

    const input = ddbMock.commandCalls(GetCommand)[0].args[0].input;
    expect(input.Key).toEqual({ pk: 'DNS#latest', sk: 'all' });
  });

  it('returns the cycle the aggregate was stored in', async () => {
    const cycleTs = '2026-12-30T11:55:00Z';
    ddbMock.on(GetCommand).resolves({ Item: { dns: { enabled: true }, cycleTs } });
    await expect(getDns()).resolves.toEqual({ enabled: true, cycleTs });
  });

  it('reads the item of one cluster', async () => {
    ddbMock.on(GetCommand, { Key: { pk: 'DNS#latest', sk: 'blue' } }).resolves({ Item: { dns: { enabled: true } } });
    await expect(getDns('blue')).resolves.toEqual({ enabled: true, cycleTs: null });
  });

  it('returns null when the item is missing', async () => {
    ddbMock.on(GetCommand).resolves({});
    await expect(getDns()).resolves.toBeNull();
  });
});

describe('getCollectionHistory', () => {
  const stats = (rows: number) =>
    ({ started: 4, succeeded: 4, failed: 0, throttled: 0, rows });
  // DDB returns the STATUS#collect partition descending by sk: the 'latest'
  // pointer row ('l' > '2') sorts after every ISO cycleTs, so it arrives FIRST.
  const historyItems = [
    { pk: 'STATUS#collect', sk: 'latest', cycleTs: '2026-07-10T03:10:00Z', stats: stats(120) },
    { pk: 'STATUS#collect', sk: '2026-07-10T03:10:00Z', stats: stats(120) },
    { pk: 'STATUS#collect', sk: '2026-07-10T03:05:00Z', stats: stats(90) },
    { pk: 'STATUS#collect', sk: '2026-07-10T03:00:00Z', stats: stats(150) },
  ];

  it('queries STATUS#collect descending, excludes the latest pointer, returns oldest→newest', async () => {
    ddbMock.on(QueryCommand).resolves({ Items: historyItems });

    const history = await getCollectionHistory(24);

    const input = ddbMock.commandCalls(QueryCommand)[0].args[0].input;
    expect(Object.values(input.ExpressionAttributeValues ?? {})).toContain('STATUS#collect');
    expect(input.ScanIndexForward).toBe(false);
    expect(input.Limit).toBe(25); // n + 1 to absorb the 'latest' pointer row
    expect(history).toHaveLength(3); // 'latest' excluded
    expect(history.map((h) => h.cycleTs)).toEqual([
      '2026-07-10T03:00:00Z', '2026-07-10T03:05:00Z', '2026-07-10T03:10:00Z',
    ]); // oldest→newest for left-to-right sparklines
    expect(history.map((h) => h.stats.rows)).toEqual([150, 90, 120]);
    expect(history[2]).toEqual({ cycleTs: '2026-07-10T03:10:00Z', stats: stats(120) });
  });

  it('caps the result at n newest cycles', async () => {
    ddbMock.on(QueryCommand).resolves({ Items: historyItems });
    const history = await getCollectionHistory(2);
    expect(ddbMock.commandCalls(QueryCommand)[0].args[0].input.Limit).toBe(3);
    expect(history.map((h) => h.cycleTs)).toEqual([
      '2026-07-10T03:05:00Z', '2026-07-10T03:10:00Z',
    ]); // 2 newest, still oldest→newest
  });

  it('returns [] when the partition has no items', async () => {
    ddbMock.on(QueryCommand).resolves({});
    await expect(getCollectionHistory()).resolves.toEqual([]);
  });
});

describe('mapPool', () => {
  it('runs every task exactly once and concatenates all results in order', async () => {
    const items = [1, 2, 3, 4, 5];
    const seen: number[] = [];
    const results = await mapPool(items, 2, async (i) => {
      seen.push(i);
      return i * 10;
    });
    expect(seen.slice().sort((a, b) => a - b)).toEqual(items); // each item processed exactly once
    expect(results).toEqual([10, 20, 30, 40, 50]); // order preserved regardless of completion order
  });

  it('never runs more than `limit` tasks concurrently', async () => {
    const items = Array.from({ length: 20 }, (_, i) => i);
    let inFlight = 0;
    let maxInFlight = 0;
    const limit = 4;
    await mapPool(items, limit, async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight--;
      return null;
    });
    expect(maxInFlight).toBeLessThanOrEqual(limit);
    expect(maxInFlight).toBeGreaterThan(1); // sanity: the pool did overlap work, not run serially
  });

  it('handles a limit larger than the item count (falls back to full parallelism)', async () => {
    const results = await mapPool([1, 2], 40, async (i) => i * 2);
    expect(results).toEqual([2, 4]);
  });

  it('handles an empty items array without invoking fn', async () => {
    const fn = vi.fn(async () => 1);
    const results = await mapPool([] as number[], 5, fn);
    expect(results).toEqual([]);
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('getFlowsWindowPair cache', () => {
  const prevMonitors = process.env.MONITORS;
  beforeEach(() => { process.env.MONITORS = 'nfm-eks-demo=eks-demo'; });
  afterEach(() => {
    if (prevMonitors === undefined) delete process.env.MONITORS;
    else process.env.MONITORS = prevMonitors;
  });

  // Same module-level-cache convention as the getFlowsWindow tests above: each
  // test pins a distinct fake system time far (>> TTL) beyond any earlier test's.
  it('serves concurrent and repeat calls within the TTL from one underlying query set', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T15:30:00.000Z'));
    ddbMock.on(QueryCommand).resolves({ Items: [] });

    const [a, b] = await Promise.all([getFlowsWindowPair(6), getFlowsWindowPair(6)]);

    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(12); // 2n buckets x 1 monitor, ONCE
    expect(b).toEqual(a);

    await getFlowsWindowPair(6); // still within TTL → served from cache, no new queries
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(12);
  });

  it('stays cached within one cycle+bucket, re-queries when the boundary rolls', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T16:00:00.000Z'));
    ddbMock.on(QueryCommand).resolves({ Items: [] });

    await getFlowsWindowPair(6);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(12);

    vi.setSystemTime(new Date('2026-07-08T16:00:20.000Z')); // same bucket+cycle → cached
    await getFlowsWindowPair(6);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(12);

    vi.setSystemTime(new Date('2026-07-08T16:05:00.001Z')); // grid rolled
    await getFlowsWindowPair(6);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(15); // the three newest buckets
  });

  it('does not cache a rejected pair fetch', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T16:30:00.000Z'));
    ddbMock.on(QueryCommand).rejects(new Error('boom'));
    await expect(getFlowsWindowPair(6)).rejects.toThrow('boom');

    ddbMock.on(QueryCommand).resolves({ Items: [] });
    const { current, prior } = await getFlowsWindowPair(6); // immediate retry re-queries
    expect(current).toEqual([]);
    expect(prior).toEqual([]);
  });

  it('keeps deduping onto an in-flight fetch that outlives the TTL', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T17:30:00.000Z'));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    ddbMock.on(QueryCommand).callsFake(async () => { await gate; return { Items: [] }; });

    const first = getFlowsWindowPair(6);
    // Time passes while the fetch is still in flight (a 7d window under DDB
    // throttling routinely runs 10s+): within the same cycle+bucket a fresh
    // call must join the pending fetch, never launch a duplicate fan-out.
    vi.setSystemTime(new Date('2026-07-08T17:30:10.001Z'));
    const second = getFlowsWindowPair(6);
    release();
    const [a, b] = await Promise.all([first, second]);

    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(12); // ONE underlying query set
    expect(b).toEqual(a);
  });

  it('shares one concurrency budget across both pair halves', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T18:30:00.000Z'));
    let inFlight = 0;
    let maxInFlight = 0;
    ddbMock.on(QueryCommand).callsFake(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve(); // yield so concurrent workers overlap
      inFlight--;
      return { Items: [] };
    });

    await getFlowsWindowPair(60); // n=60 > 36 -> 2x5 closed-hour HFLOW parts across the two halves

    // Two per-half pools would double the fan-out ceiling past the socket pool
    // (2 x BUCKET_QUERY_CONCURRENCY x monitors) — the halves must share one.
    expect(maxInFlight).toBeLessThanOrEqual(40);
  });
});

describe('flows cache eviction', () => {
  const prevMonitors = process.env.MONITORS;
  beforeEach(() => { process.env.MONITORS = 'nfm-eks-demo=eks-demo'; });
  afterEach(() => {
    if (prevMonitors === undefined) delete process.env.MONITORS;
    else process.env.MONITORS = prevMonitors;
  });

  it('drops stale-version entries on the next cache access so old windows are not retained', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T19:30:00.000Z'));
    ddbMock.on(QueryCommand).resolves({ Items: [] });

    await getFlowsWindow(12); // sweeps every stale entry from earlier tests, then caches w:12
    await getFlowsWindowPair(6);
    expect(flowsCacheSize()).toBe(2);

    vi.setSystemTime(new Date('2026-07-08T19:35:00.001Z')); // boundary rolled → both stale
    await getFlowsWindow(3);
    expect(flowsCacheSize()).toBe(1); // only the fresh n=3 entry survives
  });
});

describe('flows cache versioning (collector cycle)', () => {
  const prevMonitors = process.env.MONITORS;
  beforeEach(() => { process.env.MONITORS = 'nfm-eks-demo=eks-demo'; });
  afterEach(() => {
    if (prevMonitors === undefined) delete process.env.MONITORS;
    else process.env.MONITORS = prevMonitors;
  });

  // The cycle probe (STATUS#collect latest) is memoized ~15s, so tests advance
  // 20s between phases to force a re-probe while staying inside one 5-min bucket.
  it('re-queries when the collector writes a new cycle', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T20:00:00.000Z'));
    ddbMock.on(QueryCommand).resolves({ Items: [] });
    ddbMock.on(GetCommand).resolves({ Item: { cycleTs: 'A', stats: {} } });

    await getFlowsWindow(12);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(12);

    vi.setSystemTime(new Date('2026-07-08T20:00:20.000Z')); // same bucket; probe memo expired
    ddbMock.on(GetCommand).resolves({ Item: { cycleTs: 'B', stats: {} } });
    await getFlowsWindow(12);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(14); // new data → the two buckets it can be in
  });

  it('falls back to boundary-only versioning when the status probe fails', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T20:30:00.000Z'));
    ddbMock.on(QueryCommand).resolves({ Items: [] });
    ddbMock.on(GetCommand).rejects(new Error('status unavailable'));

    await getFlowsWindow(12); // probe failure must not fail the request
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(12);

    vi.setSystemTime(new Date('2026-07-08T20:30:20.000Z')); // still same bucket
    await getFlowsWindow(12);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(12); // still cached
  });

  it('keeps deduping onto an in-flight fetch across a version roll', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T22:04:50.000Z'));
    ddbMock.on(GetCommand).resolves({ Item: { cycleTs: 'A', stats: {} } });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    ddbMock.on(QueryCommand).callsFake(async () => { await gate; return { Items: [] }; });

    const first = getFlowsWindowPair(6);
    await vi.advanceTimersByTimeAsync(0); // drain microtasks so the entry lands pre-roll

    // The 5-min grid rolls while the fetch is still in flight. A pending fetch
    // must keep absorbing callers (its data is at most one cycle stale) —
    // sweeping it re-launches the same full fan-out concurrently, the exact
    // pileup the 2026-07-14 OOM hotfix removed.
    vi.setSystemTime(new Date('2026-07-08T22:05:00.001Z'));
    const second = getFlowsWindowPair(6);
    release();
    const [a, b] = await Promise.all([first, second]);

    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(12); // ONE fan-out
    expect(b).toEqual(a);
  });

  it('keeps the last known cycle when the probe starts failing (no flush flip-flop)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T22:20:00.000Z'));
    ddbMock.on(QueryCommand).resolves({ Items: [] });
    ddbMock.on(GetCommand).resolves({ Item: { cycleTs: 'STICKY', stats: {} } });

    await getFlowsWindow(12);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(12);

    // A transient probe blip (DDB throttling — likeliest exactly under load)
    // must not flip the version and flush every cached window.
    vi.setSystemTime(new Date('2026-07-08T22:20:20.000Z')); // memo expired, same bucket
    ddbMock.on(GetCommand).rejects(new Error('throttled'));
    await getFlowsWindow(12);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(12); // still cached
  });

  it('memoizes the cycle probe — at most one STATUS GetCommand per memo window', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T22:40:00.000Z'));
    ddbMock.on(QueryCommand).resolves({ Items: [] });
    ddbMock.on(GetCommand).resolves({ Item: { cycleTs: 'A', stats: {} } });

    await getFlowsWindow(12);
    await getFlowsWindow(6);
    await cachedLens('probe-memo-check', async () => 1);

    expect(ddbMock.commandCalls(GetCommand)).toHaveLength(1);
  });

  it('clears the idle timer when an entry is dropped, so nothing pins evicted results', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T23:00:00.000Z'));
    ddbMock.on(QueryCommand).resolves({ Items: [] });
    ddbMock.on(GetCommand).resolves({ Item: { cycleTs: 'A', stats: {} } });

    await getFlowsWindow(12); // settles → arms its idle timer
    expect(vi.getTimerCount()).toBe(1);

    vi.setSystemTime(new Date('2026-07-08T23:05:00.001Z')); // roll → old entry swept
    await getFlowsWindow(12);
    // The swept entry's timer must be cleared — a live timer closure would keep
    // the old window's flow arrays reachable for the full 330s max-age.
    expect(vi.getTimerCount()).toBe(1);
  });

  it('cap eviction never drops a pending fetch', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T23:20:00.000Z'));
    ddbMock.on(GetCommand).resolves({ Item: { cycleTs: 'A', stats: {} } });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    ddbMock.on(QueryCommand).callsFake(async () => { await gate; return { Items: [] }; });

    const pending = getFlowsWindowPair(6); // in flight, held open by the gate
    await vi.advanceTimersByTimeAsync(0); // entry lands as the OLDEST key in the map

    // Param churn floods the cache past the 200-entry cap while the fetch is
    // still in flight — the oldest-first eviction must skip the pending entry.
    for (let i = 0; i < 230; i++) await cachedLens(`churn:${i}`, async () => i);

    const joined = getFlowsWindowPair(6); // must join the pending fetch, not re-launch
    release();
    await Promise.all([pending, joined]);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(12); // ONE fan-out
  });
});

describe('cachedLens (route aggregate cache)', () => {
  it('computes once per key per version and returns the cached result', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-09T00:30:00.000Z'));
    ddbMock.on(GetCommand).resolves({ Item: { cycleTs: 'A', stats: {} } });
    const compute = vi.fn(async () => ({ total: 42 }));

    const a = await cachedLens('cost?buckets=12', compute);
    const b = await cachedLens('cost?buckets=12', compute);

    expect(compute).toHaveBeenCalledTimes(1);
    expect(b).toBe(a);
  });

  it('keys results by cache key so different params never collide', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-09T00:40:00.000Z'));
    ddbMock.on(GetCommand).resolves({ Item: { cycleTs: 'A', stats: {} } });
    const c1 = vi.fn(async () => 1);
    const c2 = vi.fn(async () => 2);

    expect(await cachedLens('net?buckets=12', c1)).toBe(1);
    expect(await cachedLens('net?buckets=72', c2)).toBe(2);
    expect(c1).toHaveBeenCalledTimes(1);
    expect(c2).toHaveBeenCalledTimes(1);
  });

  it('recomputes when the collector cycle changes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-09T00:50:00.000Z'));
    ddbMock.on(GetCommand).resolves({ Item: { cycleTs: 'A', stats: {} } });
    const compute = vi.fn(async () => 'v');

    await cachedLens('movers?buckets=6', compute);
    vi.setSystemTime(new Date('2026-07-09T00:50:20.000Z')); // probe memo expired
    ddbMock.on(GetCommand).resolves({ Item: { cycleTs: 'B', stats: {} } });
    await cachedLens('movers?buckets=6', compute);

    expect(compute).toHaveBeenCalledTimes(2);
  });

  it('caps the cache entry count', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-09T01:00:00.000Z'));
    ddbMock.on(GetCommand).resolves({ Item: { cycleTs: 'A', stats: {} } });

    for (let i = 0; i < 230; i++) await cachedLens(`cap:${i}`, async () => i);
    expect(flowsCacheSize()).toBeLessThanOrEqual(200);
  });
});

describe('lensCacheKey', () => {
  it('is stable across query-param order and distinct per route', () => {
    expect(lensCacheKey('cost', 'https://x/api/analytics/cost?b=2&a=1'))
      .toBe(lensCacheKey('cost', 'https://x/api/analytics/cost?a=1&b=2'));
    expect(lensCacheKey('cost', 'https://x/api?a=1'))
      .not.toBe(lensCacheKey('latency', 'https://x/api?a=1'));
    expect(lensCacheKey('anomalies', 'https://x/api?buckets=12&sigma=3'))
      .toContain('sigma=3');
  });

  it('re-encodes params so delimiter characters inside values cannot forge a colliding key', () => {
    // buckets=12%26sigma%3D9 is ONE param whose value contains '&sigma=9' after
    // decoding — it must never share a cache key with the two-param request.
    expect(lensCacheKey('anomalies', 'https://x/api?buckets=12%26sigma%3D9'))
      .not.toBe(lensCacheKey('anomalies', 'https://x/api?buckets=12&sigma=9'));
  });
});

describe('ddb socket pool', () => {
  it('uses a keep-alive agent sized above the query fan-out ceiling', () => {
    expect(ddbSocketAgent.options.keepAlive).toBe(true);
    // One window/pair fetch keeps BUCKET_QUERY_CONCURRENCY(40) buckets in flight
    // x ~5 monitors ≈ 200 concurrent queries, and two differently-keyed fetches
    // (e.g. w:2016 + p:2016) can overlap — the pool must cover ~400, with room
    // for monitor growth. The SDK default 50-socket agent queued the rest
    // (observed live as socket-capacity warnings + menu latency + queue-held
    // memory before the OOM).
    expect(ddbSocketAgent.maxSockets).toBeGreaterThanOrEqual(400);
  });

  it('gives up a query without an answer: every window with that part would wait for it', () => {
    expect(ddbRequests).toMatchObject({ httpsAgent: ddbSocketAgent, requestTimeout: 15_000, throwOnRequestTimeout: true });
  });
});

describe('queryEdgeSeries', () => {
  it('queries GSI3 by EDGE#<hash> newest first with limit', async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [{ edgeHash: 'abc', bucket: '2026-07-08T11:45:00Z' }] });
    const series = await queryEdgeSeries('abc', 50);
    const input = ddbMock.commandCalls(QueryCommand)[0].args[0].input;
    expect(input.IndexName).toBe('GSI3');
    expect(Object.values(input.ExpressionAttributeValues ?? {})).toContain('EDGE#abc');
    expect(input.ScanIndexForward).toBe(false);
    expect(input.Limit).toBe(50);
    expect(series).toHaveLength(1);
  });
});

describe('the end of a window', () => {
  const prevMonitors = process.env.MONITORS;
  beforeEach(() => { process.env.MONITORS = 'nfm-eks-demo=eks-demo'; vi.useFakeTimers(); });
  afterEach(() => {
    if (prevMonitors === undefined) delete process.env.MONITORS;
    else process.env.MONITORS = prevMonitors;
  });
  const at = (now: string, cycleTs: string) => {
    ddbMock.reset();
    vi.setSystemTime(new Date(now));
    ddbMock.on(GetCommand).resolves({ Item: { cycleTs, stats: {} } });
    ddbMock.on(QueryCommand).callsFake((input) => {
      const bucket = String(input.ExpressionAttributeValues[':pk']).split('#')[1];
      return { Items: [{ edgeHash: bucket, bucket, monitor: 'nfm-eks-demo', metric: 'DATA_TRANSFERRED', value: 1, a: {}, b: {} }] };
    });
  };
  const newest = (flows: { bucket: string }[]) => flows.map((f) => f.bucket).sort().at(-1);

  it('is the last finished collection while the new bucket is still being collected', async () => {
    at('2026-07-10T09:05:40.000Z', '2026-07-10T09:01:19.000Z');
    const { current, prior } = await getFlowsWindowPair(3);
    expect(newest(current)).toBe('2026-07-10T09:00:00Z');
    expect(newest(prior)).toBe('2026-07-10T08:45:00Z');
    expect(newest(await getFlowsWindow(3))).toBe('2026-07-10T09:00:00Z');
    expect(await getFlowsWindow(3)).toHaveLength(3);
  });

  it('moves on when that collection has finished', async () => {
    at('2026-07-10T09:06:50.000Z', '2026-07-10T09:06:19.000Z');
    expect(newest((await getFlowsWindowPair(3)).current)).toBe('2026-07-10T09:05:00Z');
    expect(newest(await getFlowsWindow(3))).toBe('2026-07-10T09:05:00Z');
  });

  it('is the clock when the collector is late by more than 15 minutes, so that the gap is seen', async () => {
    at('2026-07-10T11:20:30.000Z', '2026-07-10T11:01:19.000Z');
    expect(newest((await getFlowsWindowPair(3)).current)).toBe('2026-07-10T11:20:00Z');
  });

  it('is the clock when no collection is recorded', async () => {
    at('2026-07-10T13:05:40.000Z', 'never');
    expect(newest(await getFlowsWindow(3))).toBe('2026-07-10T13:05:00Z');
  });
});

describe('windowPlan / windowPairPlan', () => {
  it('n <= 36 stays raw and matches recentBuckets exactly', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-09T02:00:00.000Z'));
    const plan = windowPlan(12);
    expect(plan.parts.every(p => p.grain === 'raw')).toBe(true);
    expect(plan.buckets).toEqual(recentBuckets(12));
    expect(plan.windowSeconds).toBe(12 * 300);
  });

  it('n > 36 reads the newest closed hour at RAW grain: H-1 hourly parts + a 12-bucket-extended tail', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-09T02:17:33.000Z')); // open hour 02:00, tail = 01:00..02:15
    const plan = windowPlan(288); // 24h -> H=24
    const raw = plan.parts.filter(p => p.grain === 'raw');
    const hourly = plan.parts.filter(p => p.grain === 'hourly');
    // 4 open-hour buckets + the newest closed hour's 12 (its HFLOW row lags
    // the collector by ~5-15 min every hour — raw rows exist immediately):
    expect(raw.map(p => p.bucket)).toEqual(recentBuckets(16));
    expect(raw[0].bucket).toBe('2026-07-09T02:15:00Z');
    expect(raw[15].bucket).toBe('2026-07-09T01:00:00Z');
    expect(hourly).toHaveLength(23); // hourly starts at the SECOND closed hour
    expect(hourly[0].bucket).toBe('2026-07-09T00:00:00Z');
    expect(hourly[22].bucket).toBe('2026-07-08T02:00:00Z');
    expect(plan.buckets).toEqual(plan.parts.map(p => p.bucket)); // newest-first, tail then hours
    expect(plan.windowSeconds).toBe(23 * 3600 + 16 * 300); // === 24h + 20min, unchanged in total
  });

  it('7d (2016) plans 167 hourly parts (newest closed hour stays raw)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-09T03:02:00.000Z'));
    const plan = windowPlan(2016);
    expect(plan.parts.filter(p => p.grain === 'hourly')).toHaveLength(167);
    expect(plan.parts.filter(p => p.grain === 'raw')).toHaveLength(13); // 1 open + 12 newest-closed
  });

  it('pair plan over 36 buckets is symmetric closed hours, NO tail, shifted 1h off the newest closed hour', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-09T03:20:00.000Z')); // open hour 03:00
    const pair = windowPairPlan(288); // H=24 per half
    expect(pair.current).toHaveLength(24);
    expect(pair.prior).toHaveLength(24);
    expect(pair.current.every(p => p.grain === 'hourly')).toBe(true);
    expect(pair.current[0].bucket).toBe('2026-07-09T01:00:00Z'); // skips 02:00 (may not be rolled up yet)
    expect(pair.prior[0].bucket).toBe('2026-07-08T01:00:00Z');   // continues where current ends
    expect(pair.windowSeconds).toBe(24 * 3600);
  });

  it('pair plan at or under 36 buckets keeps the raw split', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-09T04:00:00.000Z'));
    const pair = windowPairPlan(6);
    expect(pair.current.every(p => p.grain === 'raw')).toBe(true);
    expect(pair.current.map(p => p.bucket)).toEqual(recentBuckets(12).slice(0, 6));
    expect(pair.prior.map(p => p.bucket)).toEqual(recentBuckets(12).slice(6));
  });

  // NO fake timers on purpose (exempt from the file's monotonic-fake-time
  // convention): the injectable `now` alone must determine every bucket string,
  // including the raw tail that recentBuckets produces — otherwise callers
  // passing a historical `now` would silently mix in wall-clock buckets.
  it('an explicit now parameter determines every bucket without fake timers', () => {
    const now = Date.parse('2026-07-01T10:17:00Z'); // open hour 10:00
    const plan = windowPlan(288, now);
    const raw = plan.parts.filter(p => p.grain === 'raw');
    const hourly = plan.parts.filter(p => p.grain === 'hourly');
    expect(raw.map(p => p.bucket)).toEqual(recentBuckets(16, now)); // 4 open + 12 newest-closed-hour
    expect(raw[0].bucket).toBe('2026-07-01T10:15:00Z');
    expect(raw[15].bucket).toBe('2026-07-01T09:00:00Z');
    expect(hourly[0].bucket).toBe('2026-07-01T08:00:00Z'); // second closed hour
  });
});

describe('grain-aware window fetch', () => {
  const prevMonitors = process.env.MONITORS;
  beforeEach(() => { process.env.MONITORS = 'nfm-eks-demo=eks-demo'; });
  afterEach(() => {
    if (prevMonitors === undefined) delete process.env.MONITORS;
    else process.env.MONITORS = prevMonitors;
  });

  it('n > 36 queries HFLOW partitions for closed hours and FLOW for the extended tail', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-09T05:07:00.000Z')); // open-hour tail = 05:05, 05:00
    ddbMock.on(QueryCommand).resolves({ Items: [] });

    await getFlowsWindow(288);

    const pks = ddbMock.commandCalls(QueryCommand)
      .map(c => (c.args[0].input.ExpressionAttributeValues ?? {})[':pk'] as string)
      .filter(pk => pk?.startsWith('FLOW#') || pk?.startsWith('HFLOW#'));
    const hflow = pks.filter(pk => pk.startsWith('HFLOW#'));
    const flow = pks.filter(pk => pk.startsWith('FLOW#'));
    expect(hflow).toHaveLength(23); // hourly from the SECOND closed hour x 1 monitor
    expect(hflow).toContain('HFLOW#2026-07-09T03:00:00Z#nfm-eks-demo');
    expect(hflow).not.toContain('HFLOW#2026-07-09T04:00:00Z#nfm-eks-demo'); // newest closed hour is raw
    expect(flow).toHaveLength(14);  // 2 open-hour + 12 newest-closed-hour buckets
    expect(flow).toContain('FLOW#2026-07-09T05:05:00Z#nfm-eks-demo');
    expect(flow).toContain('FLOW#2026-07-09T04:00:00Z#nfm-eks-demo');
  });

  it('n <= 36 keeps today\'s raw path byte-identical', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-09T06:00:00.000Z'));
    ddbMock.on(QueryCommand).resolves({ Items: [] });
    await getFlowsWindow(12);
    const pks = ddbMock.commandCalls(QueryCommand)
      .map(c => (c.args[0].input.ExpressionAttributeValues ?? {})[':pk'] as string)
      .filter(pk => pk?.startsWith('FLOW#'));
    expect(pks).toHaveLength(12);
  });

  it('pair with n > 36 fetches 2H closed hours, split symmetrically, no tail', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-09T07:03:00.000Z'));
    ddbMock.on(QueryCommand).callsFake((input) => {
      const pk = (input.ExpressionAttributeValues ?? {})[':pk'] as string;
      if (!pk?.startsWith('HFLOW#')) return { Items: [] };
      return { Items: [{ edgeHash: `e-${pk}`, bucket: pk.split('#')[1],
        monitor: 'nfm-eks-demo', value: 1 }] };
    });

    const { current, prior } = await getFlowsWindowPair(288);

    expect(current).toHaveLength(24);
    expect(prior).toHaveLength(24);
    expect(current[0].bucket).toBe('2026-07-09T05:00:00Z'); // skips 06:00 (newest closed hour)
    const pks = ddbMock.commandCalls(QueryCommand)
      .map(c => (c.args[0].input.ExpressionAttributeValues ?? {})[':pk'] as string);
    expect(pks.filter(pk => pk?.startsWith('FLOW#'))).toHaveLength(0); // no tail
  });

  it('hourly pair shares one concurrency budget across 48 closed-hour parts', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-09T08:00:30.000Z'));
    let inFlight = 0;
    let maxInFlight = 0;
    ddbMock.on(QueryCommand).callsFake(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve(); // yield so concurrent workers overlap
      inFlight--;
      return { Items: [] };
    });

    await getFlowsWindowPair(288); // 2 x 24 closed hours = 48 hourly parts

    // Two per-half pools (24+24) could reach 48 in flight; ONE shared pool caps at 40.
    expect(maxInFlight).toBeLessThanOrEqual(40);
    expect(maxInFlight).toBeGreaterThan(1); // sanity: the pool did overlap work
  });
});

describe('windows over 3 hours', () => {
  const prevMonitors = process.env.MONITORS;
  beforeEach(() => { process.env.MONITORS = 'm1,m2,m3,m4,m5'; vi.useFakeTimers(); });
  afterEach(() => {
    if (prevMonitors === undefined) delete process.env.MONITORS;
    else process.env.MONITORS = prevMonitors;
  });
  /** The queries for flows; the one for the marks of the complete hours is none of them. */
  const inputs = () => ddbMock.commandCalls(QueryCommand).map((c) => c.args[0].input)
    .filter((i) => i.ExpressionAttributeValues?.[':pk'] !== 'HROLL#done');

  it('share at most 4 queries in flight, however many of them run at once', async () => {
    vi.setSystemTime(new Date('2026-07-11T01:07:00.000Z'));
    let inFlight = 0;
    let maxInFlight = 0;
    ddbMock.on(QueryCommand).callsFake(async () => {
      maxInFlight = Math.max(maxInFlight, ++inFlight);
      await new Promise<void>((resolve) => { queueMicrotask(resolve); });
      inFlight--;
      return { Items: [] };
    });
    await Promise.all([getFlowsWindow(288), getFlowsWindow(288, { paths: false }), getFlowsWindowPair(288)]);
    expect(inputs()).toHaveLength((37 + 25) * 5); // the day is read once, the pair adds the 25 hours before it
    expect(maxInFlight).toBe(4);
  });

  it('do not hold up a short window', async () => {
    vi.setSystemTime(new Date('2026-07-11T02:07:00.000Z'));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    ddbMock.on(QueryCommand).callsFake(async (input) => {
      if (String(input.ExpressionAttributeValues?.[':pk']).startsWith('HFLOW#')) await gate;
      return { Items: [] };
    });
    const week = getFlowsWindowPair(2016); // closed hours only: every query waits
    await expect(getFlowsWindow(12)).resolves.toEqual([]);
    release();
    await week;
  });

  it('free the place of a failed query', async () => {
    vi.setSystemTime(new Date('2026-07-11T03:07:00.000Z'));
    ddbMock.on(QueryCommand).rejects(new Error('boom'));
    for (let i = 0; i < 3; i++) await expect(getFlowsWindow(288)).rejects.toThrow('boom');
    ddbMock.on(QueryCommand).resolves({ Items: [] });
    await expect(getFlowsWindow(288)).resolves.toEqual([]);
  });

  it('leave out the traversed components and the key attributes when the caller does not need paths', async () => {
    vi.setSystemTime(new Date('2026-07-11T04:07:00.000Z'));
    ddbMock.on(QueryCommand).resolves({ Items: [] });
    await getFlowsWindow(288, { paths: false });
    await getFlowsWindowPair(288, { paths: false });
    for (const input of inputs()) {
      const read = input.ProjectionExpression!.split(',').map((p) => input.ExpressionAttributeNames![p.trim()]);
      expect(read.sort()).toEqual(['a', 'b', 'bucket', 'category', 'dnatIp', 'edgeHash', 'metric', 'monitor',
        'snatIp', 'targetPort', 'unit', 'value']);
    }
  });

  it('are kept apart by what was read, and read everything by default', async () => {
    vi.setSystemTime(new Date('2026-07-11T05:07:00.000Z'));
    ddbMock.on(QueryCommand).resolves({ Items: [] });
    await getFlowsWindow(288, { paths: false });
    const before = inputs().length;
    await getFlowsWindow(288); // must not get the rows without paths
    expect(inputs().length).toBe(2 * before);
    expect(inputs().slice(before).every((i) => i.ProjectionExpression === undefined)).toBe(true);
    await getFlowsWindow(288, { paths: false });
    expect(inputs().length).toBe(2 * before);
  });

  it('a window up to 3 hours is read whole and shared, with or without paths', async () => {
    vi.setSystemTime(new Date('2026-07-11T06:07:00.000Z'));
    ddbMock.on(QueryCommand).resolves({ Items: [] });
    await Promise.all([getFlowsWindow(36), getFlowsWindow(36, { paths: false })]);
    expect(inputs()).toHaveLength(36 * 5);
    expect(inputs().every((i) => i.ProjectionExpression === undefined)).toBe(true);
  });
});

describe('isFlowsWindowCached', () => {
  const prevMonitors = process.env.MONITORS;
  beforeEach(() => { process.env.MONITORS = 'nfm-eks-demo=eks-demo'; });
  afterEach(() => {
    if (prevMonitors === undefined) delete process.env.MONITORS;
    else process.env.MONITORS = prevMonitors;
  });
  const queries = () => ddbMock.commandCalls(QueryCommand).length;

  it('is false before the first read, true after it, false after the 5-minute grid rolls, and never starts a query of its own for flows', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-12T00:00:00.000Z'));
    ddbMock.on(GetCommand).resolves({ Item: { cycleTs: 'A', stats: {} } });
    ddbMock.on(QueryCommand).resolves({ Items: [] });

    expect(await isFlowsWindowCached(12)).toBe(false);
    expect(queries()).toBe(0);

    await getFlowsWindow(12);
    expect(await isFlowsWindowCached(12)).toBe(true);
    expect(await isFlowsWindowCached(6)).toBe(true); // part of the hour that was just read
    expect(await isFlowsWindowCached(24)).toBe(false);
    expect(queries()).toBe(12);

    const size = flowsCacheSize();
    vi.setSystemTime(new Date('2026-07-12T00:05:00.001Z'));
    expect(await isFlowsWindowCached(12)).toBe(false);
    expect(flowsCacheSize()).toBe(size); // the stale entry is left for the next read to sweep
    expect(queries()).toBe(12);
  });

  it('is false for a read still in flight and after the collector wrote a new cycle', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-12T00:10:00.000Z'));
    ddbMock.on(GetCommand).resolves({ Item: { cycleTs: 'A', stats: {} } });
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    ddbMock.on(QueryCommand).callsFake(async () => { await gate; return { Items: [] }; });

    const pending = getFlowsWindow(12);
    expect(await isFlowsWindowCached(12)).toBe(false);
    release();
    await pending;
    expect(await isFlowsWindowCached(12)).toBe(true);

    vi.setSystemTime(new Date('2026-07-12T00:10:20.000Z')); // same bucket; probe memo expired
    ddbMock.on(GetCommand).resolves({ Item: { cycleTs: 'B', stats: {} } });
    expect(await isFlowsWindowCached(12)).toBe(false);
  });
});

describe('flows that two monitors report', () => {
  const prevMonitors = process.env.MONITORS;
  beforeEach(() => {
    process.env.MONITORS = 'nfm-vpc-all=,nfm-eks-demo=eks-demo';
    vi.useFakeTimers();
    ddbMock.on(QueryCommand).callsFake((input) => {
      const [, bucket, monitor] = ((input.ExpressionAttributeValues ?? {})[':pk'] as string).split('#');
      const row = (edgeHash: string, value: number) =>
        ({ edgeHash, bucket, monitor, metric: 'DATA_TRANSFERRED', category: 'INTER_AZ', value, a: {}, b: {} });
      return { Items: monitor === 'nfm-vpc-all' ? [row('both', 10), row('vpc-only', 1)] : [row('both', 10)] };
    });
  });
  afterEach(() => {
    if (prevMonitors === undefined) delete process.env.MONITORS;
    else process.env.MONITORS = prevMonitors;
  });
  const brief = (flows: { edgeHash: string; monitor: string }[]) => flows.map((f) => [f.edgeHash, f.monitor]);

  it('a window has each flow once, as the cluster monitor reported it', async () => {
    vi.setSystemTime(new Date('2026-09-19T01:02:00Z'));
    expect(brief(await getFlowsWindow(1))).toEqual([['both', 'nfm-eks-demo'], ['vpc-only', 'nfm-vpc-all']]);
  });

  it('everyMonitor gives all reports, from the same read', async () => {
    vi.setSystemTime(new Date('2026-09-19T02:02:00Z'));
    const [once, all] = await Promise.all([getFlowsWindow(1), getFlowsWindow(1, { everyMonitor: true })]);
    expect(once).toHaveLength(2);
    expect(brief(all)).toEqual([['both', 'nfm-eks-demo'], ['both', 'nfm-vpc-all'], ['vpc-only', 'nfm-vpc-all']]);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(2); // one per monitor
  });

  it('both halves of a pair have each flow once', async () => {
    vi.setSystemTime(new Date('2026-09-19T03:02:00Z'));
    const { current, prior } = await getFlowsWindowPair(1);
    expect([current.length, prior.length]).toEqual([2, 2]);
  });

  it('hourly rows are counted once too', async () => {
    vi.setSystemTime(new Date('2026-09-19T04:02:00Z'));
    const flows = await getFlowsWindow(48);
    expect(new Set(flows.map((f) => `${f.bucket}|${f.edgeHash}`)).size).toBe(flows.length);
  });
});

describe('the flows of one cluster', () => {
  const prevMonitors = process.env.MONITORS;
  const THREE = 'nfm-vpc-all=,nfm-eks-one=one=nfm-vpc-all,nfm-eks-two=two';
  const POD: Record<string, string> = { 'nfm-eks-one': '10.1.0.1', 'nfm-eks-two': '10.2.0.1', 'nfm-vpc-all': '10.1.0.1' };
  beforeEach(() => {
    vi.useFakeTimers();
    ddbMock.on(QueryCommand).callsFake((input) => {
      const [, bucket, monitor] = ((input.ExpressionAttributeValues ?? {})[':pk'] as string).split('#');
      return { Items: [{ edgeHash: 'e', bucket, monitor, metric: 'DATA_TRANSFERRED', category: 'INTER_AZ', value: 10,
        a: { ip: POD[monitor], podNamespace: 'db', podName: 'store-0' }, b: { ip: '10.9.0.1' } }] };
    });
  });
  afterEach(() => {
    if (prevMonitors === undefined) delete process.env.MONITORS;
    else process.env.MONITORS = prevMonitors;
  });
  const brief = (flows: FlowEdge[]) => flows.map((f) => [f.monitor, f.a.cluster]);

  it('are what its monitor reports, from the read of all clusters and with the names as reported', async () => {
    process.env.MONITORS = THREE;
    vi.setSystemTime(new Date('2026-09-20T01:02:00Z'));
    expect(brief(await getFlowsWindow(1))).toEqual([['nfm-eks-one', 'one'], ['nfm-eks-two', 'two']]);
    const queries = ddbMock.commandCalls(QueryCommand).length;
    expect(brief(await getFlowsWindow(1, { cluster: 'two' }))).toEqual([['nfm-eks-two', undefined]]);
    expect(brief(await getFlowsWindow(1, { cluster: 'two', everyMonitor: true }))).toEqual([['nfm-eks-two', undefined]]);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(queries);
  });

  it('come in both halves of a pair', async () => {
    process.env.MONITORS = THREE;
    vi.setSystemTime(new Date('2026-09-20T02:02:00Z'));
    const { current, prior } = await getFlowsWindowPair(1, { cluster: 'one' });
    expect([brief(current), brief(prior)]).toEqual([[['nfm-eks-one', undefined]], [['nfm-eks-one', undefined]]]);
    expect((await getFlowsWindowPair(1)).current).toHaveLength(2);
  });

  it('are none for a cluster that is not collected, and all without a choice', async () => {
    process.env.MONITORS = THREE;
    vi.setSystemTime(new Date('2026-09-20T03:02:00Z'));
    expect(await getFlowsWindow(1, { cluster: 'gone' })).toEqual([]);
    expect(await getFlowsWindowPair(1, { cluster: 'gone' })).toEqual({ current: [], prior: [] });
    for (const cluster of ['all', '', null, undefined]) expect(await getFlowsWindow(1, { cluster })).toHaveLength(2);
  });

  it('count once where two monitors watch the same cluster', async () => {
    process.env.MONITORS = 'nfm-eks-one=one,nfm-eks-two=two,nfm-vpc-all=one';
    vi.setSystemTime(new Date('2026-09-20T04:02:00Z'));
    expect(brief(await getFlowsWindow(1, { cluster: 'one' }))).toEqual([['nfm-eks-one', undefined]]);
  });

  it('have no cluster in their names while only one is collected', async () => {
    process.env.MONITORS = 'nfm-vpc-all=,nfm-eks-one=one';
    vi.setSystemTime(new Date('2026-09-20T05:02:00Z'));
    expect(brief(await getFlowsWindow(1))).toEqual([['nfm-eks-one', undefined]]);
  });
});

describe('a cluster whose query failed for one bucket', () => {
  const prevMonitors = process.env.MONITORS;
  beforeEach(() => {
    process.env.MONITORS = 'nfm-vpc-all=,nfm-eks-one=one=nfm-vpc-all,nfm-eks-two=two';
    vi.useFakeTimers();
    ddbMock.on(QueryCommand).callsFake((input) => {
      const [, bucket, monitor] = ((input.ExpressionAttributeValues ?? {})[':pk'] as string).split('#');
      // Of the first bucket only the monitor of all VPCs has the flow, without the cluster of its pod.
      if (monitor === 'nfm-eks-two' || (monitor === 'nfm-eks-one' && bucket.endsWith(':55:00Z'))) return { Items: [] };
      return { Items: [{ edgeHash: 'e', bucket, monitor, metric: 'DATA_TRANSFERRED', category: 'INTER_AZ', value: 10,
        a: { ip: '10.9.0.1' }, b: { ip: '10.1.0.1', podNamespace: 'db', podName: 'store-0' } }] };
    });
  });
  afterEach(() => {
    if (prevMonitors === undefined) delete process.env.MONITORS;
    else process.env.MONITORS = prevMonitors;
  });
  const brief = (flows: FlowEdge[]) => flows.map((f) => [f.bucket.slice(11, 16), f.monitor, f.b.cluster]);

  it('keeps its names in a window', async () => {
    vi.setSystemTime(new Date('2026-09-21T02:02:00Z'));
    expect(brief(await getFlowsWindow(2))).toEqual([['02:00', 'nfm-eks-one', 'one'], ['01:55', 'nfm-vpc-all', 'one']]);
    expect(brief(await getFlowsWindow(2, { everyMonitor: true }))).toContainEqual(['01:55', 'nfm-vpc-all', undefined]);
  });

  it('keeps them in a pair, also when the other half knows the pod', async () => {
    vi.setSystemTime(new Date('2026-09-21T04:02:00Z'));
    const { current, prior } = await getFlowsWindowPair(1);
    expect([brief(current), brief(prior)]).toEqual([[['04:00', 'nfm-eks-one', 'one']], [['03:55', 'nfm-vpc-all', 'one']]]);
  });
});

describe('port 0', () => {
  // NFM reports 0 where it does not know the port.
  const row = (targetPort: number) => ({ edgeHash: `e${targetPort}`, bucket: 'b', monitor: 'm', metric: 'DATA_TRANSFERRED', category: 'INTRA_AZ', value: 1, a: {}, b: {}, targetPort });

  it('is no port in the flows of a window, of a pod and of an edge', async () => {
    ddbMock.on(GetCommand).resolves({});
    ddbMock.on(QueryCommand).resolves({ Items: [row(0), row(443)] });
    for (const read of [() => getFlowsWindow(1), () => queryPodFlows('shop', 'api', 10), () => queryEdgeSeries('e', 10)]) {
      const ports = new Set((await read()).map((f) => f.targetPort));
      expect(ports).toEqual(new Set([undefined, 443]));
    }
  });

  it('is no port in the topology', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { topology: { nodes: [], edges: [{ targetPort: 0 }, { targetPort: 53 }] } } });
    expect((await getTopology())!.edges.map((e) => e.targetPort)).toEqual([undefined, 53]);
  });
});
