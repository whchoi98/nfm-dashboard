// app/src/lib/analytics/reliability.test.ts
import { describe, it, expect } from 'vitest';
import { breachSeverity, errorRates, ratePer, thresholdBreaches, reliabilityLens, correlation } from './reliability';
import type { FlowEdge } from '../types';

const flows = [
  { edgeHash:'e1', metric:'DATA_TRANSFERRED', value:1e9, a:{podNamespace:'shop',serviceName:'api'}, b:{podNamespace:'shop',serviceName:'db'} },
  { edgeHash:'e1', metric:'RETRANSMISSIONS', value:30, a:{podNamespace:'shop',serviceName:'api'}, b:{podNamespace:'shop',serviceName:'db'} },
  { edgeHash:'e1', metric:'TIMEOUTS', value:2, a:{podNamespace:'shop',serviceName:'api'}, b:{podNamespace:'shop',serviceName:'db'} },
  { edgeHash:'e1', metric:'ROUND_TRIP_TIME', value:900, a:{podNamespace:'shop',serviceName:'api'}, b:{podNamespace:'shop',serviceName:'db'} },
] as any as FlowEdge[];

it('ratePer normalizes per GB', () => {
  const rows = ratePer(flows,'service');
  const api = rows.find(r => r.key==='shop/api')!;
  expect(api.retransRate).toBeCloseTo(30);   // 30 / (1e9/1e9)
  expect(api.timeoutRate).toBeCloseTo(2);
});
it('thresholdBreaches flags high retrans', () => {
  expect(thresholdBreaches(ratePer(flows,'service'),{retransRate:10,timeoutRate:5}).length).toBeGreaterThan(0);
});
it('reliabilityLens scatter joins rtt+retrans', () => {
  const rl = reliabilityLens(flows);
  expect(rl.scatter.find(s => s.rtt===900 && s.retransmissions===30)).toBeTruthy();
});

it('scatter: the same pods of two clusters are two points', () => {
  const of = (cluster: string) => flows.map((f) => ({ ...f, a: { ...f.a, cluster }, b: { ...f.b, cluster } }));
  expect(reliabilityLens([...of('one'), ...of('two')]).scatter.map((s) => [s.label, s.retransmissions]))
    .toEqual([['shop/api@one → shop/db@one', 30], ['shop/api@two → shop/db@two', 30]]);
});

const pt = (rtt: number, retransmissions: number) => ({ key: `${rtt}`, label: 'x', rtt, retransmissions, bytes: 1 });
it('correlation: perfect positive → ~1, perfect negative → ~-1, <2 points → null', () => {
  expect(correlation([pt(1,1), pt(2,2), pt(3,3)]).r).toBeCloseTo(1, 6);
  expect(correlation([pt(1,3), pt(2,2), pt(3,1)]).r).toBeCloseTo(-1, 6);
  expect(correlation([pt(1,1)]).r).toBeNull();
  expect(correlation([]).n).toBe(0);
});
it('correlation: zero variance → null (no NaN)', () => {
  expect(correlation([pt(5,1), pt(5,2)]).r).toBeNull(); // rtt constant
});
it('reliabilityLens exposes correlation computed from its scatter points', () => {
  const rl = reliabilityLens(flows);
  expect(rl.correlation).toEqual(correlation(rl.scatter));
  expect(rl.correlation.n).toBe(rl.scatter.length);
});

describe('a breach', () => {
  const row = (bytes: number, retransmissions: number, timeouts: number) => ({
    key: 'k', label: 'k', bytes, retransmissions, timeouts,
    retransRate: retransmissions / (bytes / 1e9), timeoutRate: timeouts / (bytes / 1e9),
  });

  it('needs 5 events of the kind that breaks the threshold', () => {
    expect(thresholdBreaches([row(20e6, 4, 4)])).toEqual([]);
    expect(thresholdBreaches([row(20e6, 5, 0)])).toHaveLength(1);
    expect(thresholdBreaches([row(20e6, 0, 5)])).toHaveLength(1);
  });

  it('is critical beyond twice a threshold, with enough traffic for a rate', () => {
    expect(breachSeverity(row(1e9, 20, 0))).toBe('warn');
    expect(breachSeverity(row(1e9, 21, 0))).toBe('critical');
    expect(breachSeverity(row(1e9, 0, 11))).toBe('critical');
    expect(breachSeverity(row(9e6, 900, 0))).toBe('warn');
    expect(breachSeverity(row(1e9, 10, 5))).toBeNull();
    expect(breachSeverity(row(20e6, 4, 4))).toBeNull();
  });
});

it('errorRates has the targets with an event and traffic, and how many there are in all', () => {
  const at = (serviceName: string, metric: string, value: number) =>
    ({ edgeHash: serviceName, metric, value, a: { podNamespace: 'shop', serviceName }, b: { podNamespace: 'shop', serviceName } }) as any as FlowEdge;
  const { total, points } = errorRates([at('api', 'DATA_TRANSFERRED', 2e9), at('api', 'RETRANSMISSIONS', 30), at('quiet', 'DATA_TRANSFERRED', 1e9),
    at('late', 'DATA_TRANSFERRED', 1e9), at('late', 'TIMEOUTS', 1), at('unmeasured', 'TIMEOUTS', 9)]);
  expect(total).toBe(4);
  expect(points.map((p) => [p.key, p.retransRate, p.timeoutRate])).toEqual([['shop/api', 15, 0], ['shop/late', 0, 1]]);
});
