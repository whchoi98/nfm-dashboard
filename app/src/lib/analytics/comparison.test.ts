import { describe, expect, it } from 'vitest';
import type { EndpointInfo, FlowEdge } from '../types';
import { detectAnomalies } from './anomalies';
import { attentionItems } from './attention';
import { compositeConditions } from './composite-conditions';
import { lackingMonitors, notComparable } from './comparison';

const OPTS = { retransThreshold: 10, timeoutThreshold: 5, sigma: 3 };
const pod = (name: string, cluster?: string): EndpointInfo => ({ podNamespace: 'shop', serviceName: name, ...(cluster && { cluster }) });
/** The same value in each of these 5-minute buckets of one window. */
const rows = (monitor: string, window: 'now' | 'before', buckets: number[], end: EndpointInfo, value: number, metric: FlowEdge['metric'] = 'DATA_TRANSFERRED') =>
  buckets.map((n): FlowEdge => ({ edgeHash: JSON.stringify(end), monitor, metric, category: 'INTRA_AZ', bucket: `${window}-${n}`, value, unit: '', a: end, b: end }));
const all = Array.from({ length: 12 }, (_, i) => i);
const first = (n: number) => all.slice(0, n);

const old = [...rows('nfm-eks-one', 'now', all, pod('cart', 'one'), 50e6), ...rows('nfm-eks-one', 'before', all, pod('cart', 'one'), 50e6)];
const pairOf = (flows: FlowEdge[]) => ({
  current: flows.filter((f) => f.bucket.startsWith('now')), prior: flows.filter((f) => f.bucket.startsWith('before')) });
const attention = (flows: FlowEdge[]) => {
  const pair = pairOf(flows);
  return attentionItems(pair.current, pair.prior, { ...OPTS, skip: notComparable(pair, 12) }).map((i) => [i.name, i.signals.map((s) => s.kind)]);
};

describe('a cluster whose monitor lacks parts of a window', () => {
  const starts = [...old,
    ...rows('nfm-eks-two', 'before', [9, 10, 11], pod('cart', 'two'), 50e6), ...rows('nfm-eks-two', 'now', all, pod('cart', 'two'), 50e6)];

  it('is named, the others are not', () => {
    expect(lackingMonitors(pairOf(starts), 12)).toEqual(['nfm-eks-two']);
    const skip = notComparable(pairOf(starts), 12);
    expect([skip('shop/cart@two'), skip('shop/cart@one')]).toEqual([true, false]);
  });

  it('has no spike when it has just started', () => {
    const { current, prior } = pairOf(starts);
    expect(detectAnomalies(current, prior, OPTS).map((a) => a.key)).toEqual(['shop/cart@two']);
    expect(detectAnomalies(current, prior, { ...OPTS, skip: notComparable({ current, prior }, 12) })).toEqual([]);
    expect(attention(starts)).toEqual([]);
  });

  it('keeps the signals that need no comparison', () => {
    expect(attention([...starts, ...rows('nfm-eks-two', 'now', all, pod('cart', 'two'), 2, 'RETRANSMISSIONS')]))
      .toEqual([['shop/cart@two', ['retrans']]]);
  });

  it('has no missing services when it stopped, while those of the others are found', () => {
    const stopped = [...rows('nfm-eks-two', 'before', all, pod('cart', 'two'), 50e6), ...rows('nfm-eks-two', 'now', first(2), pod('mail', 'two'), 1),
      ...rows('nfm-eks-one', 'before', all, pod('gone', 'one'), 50e6)];
    expect(attention([...old, ...stopped])).toEqual([['shop/gone@one', ['missing']]]);
    const silent = stopped.filter((f) => f.monitor !== 'nfm-eks-two' || f.bucket.startsWith('before'));
    expect(attention([...old, ...silent])).toEqual([['shop/gone@one', ['missing']]]);
  });

  it('meets no composite condition', () => {
    const flows = [...old, ...rows('nfm-eks-two', 'before', all, pod('cart', 'two'), 500e6), ...rows('nfm-eks-two', 'now', first(3), pod('cart', 'two'), 50e6),
      ...rows('nfm-eks-two', 'now', first(3), pod('cart', 'two'), 20, 'RETRANSMISSIONS')];
    const { current, prior } = pairOf(flows);
    expect(compositeConditions(current, prior).map((r) => r.key)).toEqual(['shop/cart@two']);
    expect(compositeConditions(current, prior, undefined, notComparable({ current, prior }, 12))).toEqual([]);
  });

  it('takes the names without a cluster along: the monitor of all VPCs gave them until it started', () => {
    const vpc = rows('nfm-vpc-all', 'before', first(9), pod('cart'), 50e6);
    expect(notComparable(pairOf([...starts, ...vpc]), 12)('shop/cart')).toBe(true);
    expect(attention([...starts, ...vpc])).toEqual([]);
  });

  it('takes the addresses and instances of its own flows along, and no others', () => {
    const node = { instanceId: 'i-two', ip: '10.2.0.1' };
    const other = { instanceId: 'i-one', ip: '10.1.0.1' };
    const skip = notComparable(pairOf([...starts, ...rows('nfm-eks-two', 'now', all, node, 1), ...rows('nfm-eks-one', 'now', all, other, 1)]), 12);
    expect([skip('10.2.0.1'), skip('10.1.0.1')]).toEqual([true, false]);
  });
});

describe('one cluster monitor', () => {
  it('is judged with the whole window as before, whatever it lacks', () => {
    const flows = [...rows('nfm-vpc-all', 'before', all, pod('cart'), 1), ...rows('nfm-vpc-all', 'now', all, pod('cart'), 1),
      ...rows('nfm-eks-one', 'before', first(3), pod('cart'), 50e6)];
    expect(lackingMonitors(pairOf(flows), 12)).toEqual([]);
    expect(notComparable(pairOf(flows), 12)('shop/cart')).toBe(false);
  });
});

it('the current window may lack the bucket that is still collected', () => {
  const flows = [...old, ...rows('nfm-eks-two', 'before', first(5), pod('cart', 'two'), 1), ...rows('nfm-eks-two', 'now', first(5), pod('cart', 'two'), 1)];
  expect(lackingMonitors(pairOf(flows), 6)).toEqual([]);
  expect(lackingMonitors(pairOf(flows), 12)).toEqual(['nfm-eks-two']);
});
