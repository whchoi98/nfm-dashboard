import { describe, expect, it } from 'vitest';
import type { AlertEvent } from '../alerts';
import type { EndpointInfo, FlowEdge } from '../types';
import {
  ATTENTION_MIN_BYTES, attentionItems, buildAttentionView, MISSING_MIN_BYTES,
  type AlertsPayload, type AttentionItem,
} from './attention';
import { detectAnomalies } from './anomalies';

const OPTS = { retransThreshold: 10, timeoutThreshold: 5, sigma: 3 };

function flow(over: Partial<FlowEdge>): FlowEdge {
  return {
    edgeHash: 'h', monitor: 'm', metric: 'DATA_TRANSFERRED', category: 'INTRA_AZ',
    bucket: 'b1', value: 0, unit: 'Bytes', a: {}, b: {}, traversedConstructs: [],
    ...over,
  } as FlowEdge;
}

const svc = (name: string, ns = 'shop', more: EndpointInfo = {}): EndpointInfo => ({ podNamespace: ns, serviceName: name, ...more });
const bytes = (a: FlowEdge['a'], value: number) => flow({ value, a, b: a });
const retrans = (a: FlowEdge['a'], value: number) =>
  flow({ metric: 'RETRANSMISSIONS', unit: 'Count', value, a, b: a });
/** Keeps the current window non-empty without producing a signal. */
const alive = bytes(svc('alive'), 1);

describe('attentionItems', () => {
  it('merges retrans + composite of one service into one item with 2 signals', () => {
    const items = attentionItems(
      [bytes(svc('cart'), 1e9), retrans(svc('cart'), 15)],
      [bytes(svc('cart'), 4e9)],
      OPTS,
    );
    expect(items).toEqual([{
      key: 'service:shop/cart', name: 'shop/cart', kind: 'service', namespace: 'shop',
      severity: 'warn', magnitude: 1.5,
      signals: [
        { kind: 'retrans', metric: 'RETRANSMISSIONS', severity: 'warn', value: 15, baseline: 10, changePct: null, events: 15, bytes: 1e9 },
        { kind: 'composite', metric: null, severity: 'warn', value: 15, baseline: 10, changePct: -75 },
      ],
    }]);
  });

  it('names the clusters whose monitors saw an item, in every hour and at either end', () => {
    const clusterOf = (monitor: string) => ({ m1: 'one', m2: 'two' })[monitor];
    const node = { instanceId: 'i-1', ip: '10.0.0.1' };
    const items = attentionItems(
      [flow({ monitor: 'm1', value: 1e9, a: svc('cart'), b: node }),
        flow({ monitor: 'm1', metric: 'RETRANSMISSIONS', value: 15, a: svc('cart'), b: node }),
        flow({ monitor: 'vpc', metric: 'RETRANSMISSIONS', value: 15, a: svc('old'), b: svc('old') }),
        flow({ monitor: 'vpc', value: 1e9, a: svc('old'), b: svc('old') })],
      [flow({ monitor: 'm2', value: 1e9, a: { ip: '10.0.0.1' }, b: { ip: '10.0.0.9' } })],
      { ...OPTS, clusterOf },
    );
    expect(Object.fromEntries(items.map((i) => [i.name, i.clusters])))
      .toEqual({ 'shop/cart': ['one'], 'i-1': ['one', 'two'], 'shop/old': undefined });
  });

  it('takes the cluster of a name from the name: the monitor of one cluster also sees the other end', () => {
    const between = { monitor: 'm1', a: svc('cart', 'shop', { cluster: 'one' }), b: svc('api', 'shop', { cluster: 'two' }) };
    const items = attentionItems([flow({ ...between, value: 1e9 }), flow({ ...between, metric: 'RETRANSMISSIONS', value: 15 })], [],
      { ...OPTS, clusterOf: () => 'one' });
    expect(Object.fromEntries(items.map((i) => [i.name, i.clusters]))).toEqual({ 'shop/cart@one': ['one'], 'shop/api@two': ['two'] });
  });

  it('reports a spike with its relative change', () => {
    const items = attentionItems([bytes(svc('cart'), 400e6)], [bytes(svc('cart'), 100e6)], OPTS);
    expect(items[0]).toMatchObject({ severity: 'warn', magnitude: 4, signals: [
      { kind: 'spike', metric: 'DATA_TRANSFERRED', value: 400e6, baseline: 100e6, changePct: 300 },
    ] });
  });

  it('orders by severity, then signal count, then magnitude, then name', () => {
    const one = (name: string, events: number) => [bytes(svc(name), 1e9), retrans(svc(name), events)];
    const current = [
      ...one('b-warn', 12), ...one('a-warn', 12), ...one('big-warn', 18), ...one('crit', 25),
      ...one('two', 11), flow({ metric: 'TIMEOUTS', value: 6, a: svc('two'), b: svc('two') }),
    ];
    expect(attentionItems(current, [], OPTS).map((i) => i.name))
      .toEqual(['shop/crit', 'shop/two', 'shop/big-warn', 'shop/a-warn', 'shop/b-warn']);
  });

  it('minimum traffic: an entity below 10 MB in both hours is not listed, at 10 MB it is', () => {
    expect(ATTENTION_MIN_BYTES).toBe(10e6);
    const at = (moved: number) => attentionItems(
      [bytes(svc('cart'), moved), retrans(svc('cart'), 5)],
      [bytes(svc('cart'), moved)],
      OPTS,
    ).map((i) => i.name);
    expect(at(9.9e6)).toEqual([]);
    expect(at(10e6)).toEqual(['shop/cart']);
  });

  it('minimum events: 4 retransmissions over 20 MB are not listed, 5 are', () => {
    const at = (events: number) => attentionItems(
      [bytes(svc('cart'), 20e6), retrans(svc('cart'), events)], [bytes(svc('cart'), 20e6)], OPTS).length;
    expect([at(4), at(5)]).toEqual([0, 1]);
  });

  it('minimum traffic: applies to timeouts, spikes and IPs as well', () => {
    const ip = { ip: '10.0.0.1' };
    expect(attentionItems([
      bytes(ip, 5e6), retrans(ip, 5),
      bytes(svc('slow'), 5e6), flow({ metric: 'TIMEOUTS', value: 5, a: svc('slow'), b: svc('slow') }),
      bytes(svc('grew'), 9e6),
    ], [bytes(svc('grew'), 1e6)], OPTS)).toEqual([]);
  });

  it('minimum traffic: an entity whose traffic fell from above 10 MB stays listed', () => {
    const items = attentionItems(
      [bytes(svc('cart'), 1e6), retrans(svc('cart'), 5)],
      [bytes(svc('cart'), 4e9)],
      OPTS,
    );
    expect(items.map((i) => [i.name, i.signals.map((s) => s.kind)])).toEqual([['shop/cart', ['retrans', 'composite']]]);
  });

  it('minimum traffic: an instance counts the bytes of all its IPs', () => {
    const at = (ip: string) => ({ instanceId: 'i-1', ip });
    const items = attentionItems([
      bytes(at('10.0.0.1'), 6e6), retrans(at('10.0.0.1'), 5),
      bytes(at('10.0.0.2'), 6e6),
    ], [], OPTS);
    expect(items.map((i) => i.name)).toEqual(['i-1']);
  });

  it('missing: a service with 60 MB before and 0 now is a warn item with value 0 and baseline 60e6', () => {
    const items = attentionItems([alive], [bytes(svc('gone'), 60e6)], OPTS);
    expect(items).toEqual([{
      key: 'service:shop/gone', name: 'shop/gone', kind: 'service', namespace: 'shop',
      severity: 'warn', magnitude: 60e6 / MISSING_MIN_BYTES,
      signals: [{ kind: 'missing', metric: 'DATA_TRANSFERRED', severity: 'warn',
        value: 0, baseline: 60e6, changePct: -100 }],
    }]);
  });

  it('missing: 49 MB before is not reported', () => {
    expect(MISSING_MIN_BYTES).toBe(50e6);
    expect(attentionItems([alive], [bytes(svc('gone'), 49e6)], OPTS)).toEqual([]);
  });

  it('missing: a pod renamed by a rollout and a vanished IP are not reported', () => {
    const pod = (name: string) => ({ podNamespace: 'shop', podName: name });
    const current = [bytes(pod('cart-new'), 60e6)];
    const prior = [bytes(pod('cart-old'), 60e6), bytes({ ip: '10.0.0.9' }, 60e6)];
    expect(attentionItems(current, prior, OPTS)).toEqual([]);
  });

  it('missing: an instance whose current flows carry only its IP is not reported', () => {
    const prior = [bytes({ instanceId: 'i-1', ip: '10.0.0.1' }, 60e6)];
    expect(attentionItems([bytes({ ip: '10.0.0.1' }, 1e6)], prior, OPTS)).toEqual([]);
    expect(attentionItems([alive], prior, OPTS).map((i) => i.key)).toEqual(['instance:i-1']);
  });

  const cartPod = { podNamespace: 'shop', serviceName: 'cart', podName: 'cart-1', ip: '10.0.1.5' };
  const missingAfter = (now: FlowEdge['a']) =>
    attentionItems([bytes(now, 1e6)], [bytes(cartPod, 60e6)], OPTS).map((i) => i.key);

  it('missing: a service whose IP still moves bytes without any name is not reported', () => {
    expect(missingAfter({ ip: '10.0.1.5' })).toEqual([]);
  });

  it('missing: a service whose pod still moves bytes without a service name is not reported', () => {
    expect(missingAfter({ podNamespace: 'shop', podName: 'cart-1' })).toEqual([]);
  });

  it('missing: a pod of the same name in another cluster does not stand for the service', () => {
    const pod = (cluster: string, serviceName?: string) => ({ podNamespace: 'db', podName: 'store-0', serviceName, cluster });
    const before = [bytes(pod('one', 'store'), 60e6), bytes(pod('two', 'store'), 60e6)];
    expect(attentionItems([alive, bytes(pod('one'), 60e6)], before, OPTS).map((i) => i.name)).toEqual(['db/store@two']);
  });

  it('missing: a service whose IP now belongs to another pod is reported', () => {
    expect(missingAfter({ podNamespace: 'shop', podName: 'job-9', ip: '10.0.1.5' }))
      .toEqual(['service:shop/cart']);
  });

  const node = { instanceId: 'i-1', ip: '10.0.1.9' };
  const nodeAfter = (now: FlowEdge['a']) =>
    attentionItems([bytes(now, 1e6)], [bytes(node, 60e6)], OPTS).map((i) => i.key);

  it('missing: an instance whose flows return with a name is not reported', () => {
    expect(nodeAfter({ ...node, podNamespace: 'shop', podName: 'proxy-1' })).toEqual([]);
  });

  it('missing: an instance whose named flows carry no IP is not reported', () => {
    expect(nodeAfter({ instanceId: 'i-1' })).toEqual([]);
  });

  it('missing: an instance with no current flow of its own is still reported', () => {
    expect(nodeAfter(svc('alive'))).toEqual(['instance:i-1']);
  });

  it('missing: nothing is reported when the current window holds no flow', () => {
    expect(attentionItems([], [bytes(svc('gone'), 60e6)], OPTS)).toEqual([]);
  });

  it('missing: a service whose bytes continue while retransmissions stop is not reported', () => {
    expect(attentionItems(
      [bytes(svc('cart'), 60e6)],
      [bytes(svc('cart'), 60e6), retrans(svc('cart'), 50)],
      OPTS,
    )).toEqual([]);
  });

  it('an instance is as critical with its traffic on two addresses as on one', () => {
    const at = (ip: string) => ({ instanceId: 'i-1', ip });
    const severities = (second: string) => {
      const current = [bytes(at('10.0.0.1'), 8e6), bytes(at(second), 8e6), retrans(at('10.0.0.1'), 20)];
      // The hour before was busy as well, so that the traffic fell and both conditions are met.
      const prior = [bytes(at('10.0.0.1'), 9.9e6), bytes(at(second), 9.9e6)];
      return attentionItems(current, prior, OPTS).map((i) => i.severity);
    };
    expect(severities('10.0.0.1')).toEqual(['critical']);
    expect(severities('10.0.0.2')).toEqual(['critical']);
  });

  it('an instance with two IPs is one item with the rate of both', () => {
    const at = (ip: string) => ({ instanceId: 'i-1', ip });
    const items = attentionItems([
      bytes(at('10.0.0.1'), 1e9), retrans(at('10.0.0.1'), 15),
      bytes(at('10.0.0.2'), 1e9), retrans(at('10.0.0.2'), 40),
    ], [], OPTS);
    expect(items).toEqual([{
      key: 'instance:i-1', name: 'i-1', kind: 'instance', namespace: null,
      severity: 'critical', magnitude: 2.75,
      signals: [{ kind: 'retrans', metric: 'RETRANSMISSIONS', severity: 'critical',
        value: 27.5, baseline: 10, changePct: null, events: 55, bytes: 2e9 }],
    }]);
  });

  it('a few MB on one address do not lead the list while the instance as a whole is well', () => {
    const at = (ip: string) => ({ instanceId: 'i-1', ip });
    expect(attentionItems([bytes(at('10.0.0.1'), 2e6), retrans(at('10.0.0.1'), 900), bytes(at('10.0.0.2'), 200e9)], [], OPTS)).toEqual([]);
  });

  it('says the same as the anomalies for every target that both of them list', () => {
    const at = (ip: string) => ({ instanceId: 'i-1', ip });
    const current = [
      bytes(at('10.0.0.1'), 2e6), retrans(at('10.0.0.1'), 90), bytes(at('10.0.0.2'), 30e6), retrans(at('10.0.0.2'), 1),
      bytes(svc('cart'), 1e9), retrans(svc('cart'), 15), bytes({ ip: '10.0.0.9' }, 11e6), retrans({ ip: '10.0.0.9' }, 40),
    ];
    const listed = Object.fromEntries(detectAnomalies(current, [], OPTS).map((a) => [a.key, [a.severity, a.value]]));
    const items = attentionItems(current, [], OPTS);
    expect(items).toHaveLength(3);
    for (const i of items) expect([i.name, listed[i.name]]).toEqual([i.name, [i.severity, i.signals[0].value]]);
  });

  it('names never start with "unknown/"', () => {
    const current = [
      bytes({ ip: '10.0.0.1' }, 1e9), retrans({ ip: '10.0.0.1' }, 30),
      // No name and no IP: not an entity anyone could look into.
      bytes({ az: 'az1' }, 1e9), retrans({ az: 'az1' }, 30),
    ];
    expect(attentionItems(current, [], OPTS).map((i) => i.name)).toEqual(['10.0.0.1']);
  });

  it('prior 0 gives no NaN or Infinity in any field', () => {
    const items = attentionItems(
      [bytes(svc('new'), 1e9), retrans(svc('new'), 30), retrans(svc('nobytes'), 30)],
      [bytes(svc('new'), 0), retrans(svc('new'), 0)],
      OPTS,
    );
    expect(items).toHaveLength(1);
    const numbers = [items[0].magnitude, ...items[0].signals.flatMap((s) => [s.value, s.baseline, s.changePct])]
      .filter((n) => n !== null);
    expect(numbers.every(Number.isFinite)).toBe(true);
  });
});

const flowItem = (name: string, namespace: string | null, over: Partial<AttentionItem> = {}): AttentionItem => ({
  key: `service:${name}`, name, kind: 'service', namespace, severity: 'warn', magnitude: 2,
  signals: [{ kind: 'retrans', metric: 'RETRANSMISSIONS', severity: 'warn', value: 20, baseline: 10, changePct: null }],
  ...over,
});
const event = (kind: AlertEvent['kind'], label: string): AlertEvent =>
  ({ id: `${kind}:${label}`, severity: 'critical', kind, title: 't', label, ts: 'now', href: '/' });
const payload = (over: Partial<AlertsPayload> = {}): AlertsPayload =>
  ({ alarms: [], events: [], unavailable: [], ...over });
const alarming = payload({ alarms: [{ name: 'nfm-dashboard-x', stateValue: 'ALARM' }] });

type Input = Parameters<typeof buildAttentionView>[0];
const view = (over: Partial<Input> = {}) => buildAttentionView({
  flow: { state: 'ok', items: [], observed: true, compared: true },
  alerts: { state: 'ok', data: payload() },
  status: { state: 'ok', stale: false, stats: null },
  namespace: 'all',
  ...over,
});
const two = [flowItem('shop/cart', 'shop'), flowItem('pay/api', 'pay')];

describe('buildAttentionView', () => {
  it('adds ALARM alarms and nhi events as critical items; OK and INSUFFICIENT_DATA are ignored', () => {
    const data = payload({
      alarms: [
        { name: 'nfm-dashboard-x', stateValue: 'ALARM' },
        { name: 'nfm-dashboard-ok', stateValue: 'OK' },
        { name: 'nfm-dashboard-nodata', stateValue: 'INSUFFICIENT_DATA' },
      ],
      events: [event('nhi', 'mon-a'), event('collection', 'cycle')],
    });
    const signal = { metric: null, severity: 'critical', value: null, baseline: null, changePct: null };
    const base = { namespace: null, severity: 'critical', magnitude: Number.MAX_SAFE_INTEGER };
    expect(view({ alerts: { state: 'ok', data } }).items).toEqual([
      { ...base, key: 'monitor:mon-a', name: 'mon-a', kind: 'monitor', signals: [{ ...signal, kind: 'nhi' }] },
      { ...base, key: 'alarm:nfm-dashboard-x', name: 'nfm-dashboard-x', kind: 'alarm',
        signals: [{ ...signal, kind: 'alarm' }] },
    ]);
  });

  it('orders alarm and flow items with the same comparator as attentionItems', () => {
    const signal = two[0].signals[0];
    const many = flowItem('shop/many', 'shop', { severity: 'critical', signals: [signal, signal] });
    const out = view({
      flow: { state: 'ok', items: [two[0], many], observed: true, compared: true }, alerts: { state: 'ok', data: alarming },
    });
    expect(out.items.map((i) => i.name)).toEqual(['shop/many', 'nfm-dashboard-x', 'shop/cart']);
    expect(out.notice).toBeNull();
  });

  it('namespace filter hides other namespaces and counts them; alarms and monitors stay visible', () => {
    const out = view({
      flow: { state: 'ok', items: [...two, flowItem('10.0.0.1', null)], observed: true, compared: true },
      alerts: { state: 'ok', data: alarming },
      namespace: 'shop',
    });
    expect(out.items.map((i) => i.name)).toEqual(['nfm-dashboard-x', 'shop/cart']);
    expect(out.hidden).toBe(2);
  });

  it('stale collection drops flow items, keeps alarms, notice is stale', () => {
    const out = view({
      flow: { state: 'ok', items: two, observed: true, compared: true }, alerts: { state: 'ok', data: alarming },
      status: { state: 'ok', stale: true, stats: null }, namespace: 'shop',
    });
    expect(out.items.map((i) => i.name)).toEqual(['nfm-dashboard-x']);
    expect(out).toMatchObject({ hidden: 0, notice: 'stale' });
  });

  it('flow failed → notice failed, never empty', () => {
    expect(view({ flow: { state: 'failed', items: [], observed: false, compared: false } }).notice).toBe('failed');
  });

  it('loading flows or status shows loading; flow items wait for the status, alarms do not', () => {
    expect(view({ flow: { state: 'loading', items: [], observed: false, compared: false } }).notice).toBe('loading');
    const out = view({
      flow: { state: 'ok', items: two, observed: true, compared: true }, alerts: { state: 'ok', data: alarming },
      status: { state: 'loading', stale: false, stats: null }, namespace: 'shop',
    });
    expect(out.items.map((i) => i.name)).toEqual(['nfm-dashboard-x']);
    expect(out).toMatchObject({ hidden: 0, notice: 'loading' });
  });

  it('no visible item while alerts load → notice loading', () => {
    expect(view({ alerts: { state: 'loading', data: null } }).notice).toBe('loading');
  });

  it('status failed with no items → notice failed', () => {
    expect(view({ status: { state: 'failed', stale: false, stats: null } }).notice).toBe('failed');
    const out = view({ flow: { state: 'ok', items: two, observed: true, compared: true }, status: { state: 'failed', stale: false, stats: null } });
    expect(out.items).toHaveLength(2);
    expect(out.notice).toBeNull();
  });

  it('alerts failed or a non-empty unavailable → alertsFailed true and notice is not empty', () => {
    const failed = view({ alerts: { state: 'failed', data: null } });
    expect(failed).toMatchObject({ alertsFailed: true, notice: null });
    const partial = view({ alerts: { state: 'ok', data: payload({ unavailable: ['metrics'] }) } });
    expect(partial).toMatchObject({ alertsFailed: true, notice: null });
  });

  it('all ok and nothing hidden → notice empty', () => {
    expect(view()).toEqual({
      items: [], hidden: 0, notice: 'empty', alertsFailed: false,
      failedQueries: null, notCompared: false, lacking: [], silent: [], alertsLoading: false,
    });
  });

  it('hidden > 0 and no visible items → notice is not empty', () => {
    expect(view({ flow: { state: 'ok', items: two, observed: true, compared: true }, namespace: 'none' }))
      .toMatchObject({ items: [], hidden: 2, notice: null });
  });

  const stats = (failed: number, started = 8) =>
    ({ started, succeeded: started - failed, failed, throttled: 0, rows: 0 });
  const status = (failed: number, stale = false) => ({ state: 'ok' as const, stale, stats: stats(failed) });
  const flow = (over: Partial<Input['flow']> = {}): Input['flow'] =>
    ({ state: 'ok', items: [], observed: true, compared: true, ...over });

  it('all queries of the last cycle failed → failed, and the items of the last hour stay', () => {
    expect(view({ status: status(8) })).toMatchObject({ notice: 'failed', failedQueries: null });
    const out = view({ status: status(8), flow: flow({ items: two }) });
    expect(out.notice).toBe('failed');
    expect(out.items).toHaveLength(2);
  });

  it('an empty current hour → failed, never empty', () => {
    expect(view({ flow: flow({ observed: false, compared: false }) }))
      .toMatchObject({ notice: 'failed', notCompared: false });
  });

  it('some failed queries are counted and prevent empty', () => {
    expect(view({ status: status(3) }))
      .toMatchObject({ notice: null, failedQueries: { failed: 3, started: 8 } });
    expect(view({ status: status(3, true) })).toMatchObject({ notice: 'stale', failedQueries: null });
  });

  it('a cycle without failures, or without queries, allows empty', () => {
    expect(view({ status: status(0) }).notice).toBe('empty');
    expect(view({ status: { state: 'ok', stale: false, stats: stats(0, 0) } }).notice).toBe('empty');
  });

  it('hours that could not be compared are named and prevent empty', () => {
    expect(view({ flow: flow({ compared: false }) })).toMatchObject({ notice: null, notCompared: true });
    expect(view({ flow: flow({ compared: false }), status: status(0, true) }).notCompared).toBe(false);
  });

  it('says that the alarms are still loading only when no notice says it', () => {
    const alerts = { state: 'loading' as const, data: null };
    expect(view({ alerts, flow: flow({ items: two }) })).toMatchObject({ notice: null, alertsLoading: true });
    expect(view({ alerts })).toMatchObject({ notice: 'loading', alertsLoading: false });
  });

  describe('with several clusters', () => {
    const clusters = ['blue', 'green'];
    const items = [
      flowItem('shop/cart@blue', 'shop', { clusters: ['blue'] }), flowItem('shop/cart@green', 'shop', { clusters: ['green'] }),
      flowItem('10.0.0.1', null, { clusters }), flowItem('10.0.0.9', null),
    ];
    const seen = flow({ items, observedIn: clusters, notCompared: [] });

    it('one cluster shows its own items by their plain names, counts the others and keeps the keys of the incidents', () => {
      const out = view({ flow: seen, clusters, cluster: 'blue' });
      expect(out.items.map((i) => [i.key, i.name])).toEqual([['service:10.0.0.1', '10.0.0.1'], ['service:shop/cart@blue', 'shop/cart']]);
      expect(out.hidden).toBe(2);
      expect(view({ flow: seen, clusters, cluster: 'blue', namespace: 'shop' })).toMatchObject({ hidden: 3, items: [{ name: 'shop/cart' }] });
      expect(view({ flow: seen, clusters }).items).toHaveLength(4);
    });

    it('keeps the alarms and hides the monitors of the other clusters', () => {
      const data = payload({ ...alarming, events: [{ ...event('nhi', 'mon-blue'), cluster: 'blue' }, { ...event('nhi', 'mon-green'), cluster: 'green' }, event('nhi', 'mon-vpc')] });
      const out = view({ flow: flow({ observedIn: clusters }), alerts: { state: 'ok', data }, clusters, cluster: 'blue' });
      expect(out.items.map((i) => i.name)).toEqual(['mon-blue', 'nfm-dashboard-x']);
      expect(out.hidden).toBe(2);
    });

    it('never calls a cluster without data clear: neither a chosen one nor one of all', () => {
      const quiet = flow({ observedIn: ['blue'] });
      expect(view({ flow: quiet, clusters, cluster: 'green' })).toMatchObject({ notice: 'silent', silent: ['green'] });
      expect(view({ flow: quiet, clusters, cluster: 'gone' })).toMatchObject({ notice: 'silent', silent: ['gone'] });
      expect(view({ flow: quiet, clusters })).toMatchObject({ notice: null, silent: ['green'] });
      expect(view({ flow: quiet, clusters, cluster: 'blue' })).toMatchObject({ notice: 'empty', silent: [] });
      // A single cluster has nothing to be told apart from.
      expect(view({ flow: flow({ observedIn: [] }), clusters: ['blue'] })).toMatchObject({ notice: 'empty', silent: [] });
    });

    it('names the clusters whose changes could not be compared, and says it of the chosen one', () => {
      const part = flow({ observedIn: clusters, notCompared: ['green'] });
      expect(view({ flow: part, clusters })).toMatchObject({ notice: null, lacking: ['green'], notCompared: false });
      expect(view({ flow: part, clusters, cluster: 'green' })).toMatchObject({ notice: null, lacking: [], notCompared: true });
      expect(view({ flow: part, clusters, cluster: 'blue' })).toMatchObject({ notice: 'empty', lacking: [], notCompared: false });
    });
  });
});
