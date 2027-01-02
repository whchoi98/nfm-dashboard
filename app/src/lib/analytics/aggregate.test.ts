import { describe, it, expect } from 'vitest';
import { entitiesOf, entityKey, instanceNames, judgedRate, percentile, severityOver, sumByMetric, groupBy, ratePerGb } from './aggregate';
import type { FlowEdge } from '../types';

it('entityKey by kind', () => {
  const e = { podNamespace:'shop', podName:'api-1', serviceName:'api', instanceId:'i-1', az:'az1', vpcId:'vpc-1' };
  expect(entityKey(e,'pod')).toBe('shop/api-1');
  expect(entityKey(e,'service')).toBe('shop/api');
  expect(entityKey(e,'namespace')).toBe('shop');
  expect(entityKey(e,'az')).toBe('az1');
  expect(entityKey(e,'vpc')).toBe('vpc-1');
  expect(entityKey({},'pod')).toBe('unknown');
});

describe('entityKey with the empty texts that the collector stores for a missing name', () => {
  const none = { podNamespace: '', podName: '', serviceName: '', instanceId: '', az: '', vpcId: '', ip: '' };
  it('goes on to the next name instead of ending at unknown', () => {
    expect(entityKey({ ...none, podNamespace: 'shop', podName: 'api-1', ip: '10.0.0.1' }, 'service')).toBe('shop/api-1');
    expect(entityKey({ ...none, podNamespace: 'shop', ip: '10.0.0.1' }, 'service')).toBe('shop/10.0.0.1');
    expect(entityKey({ ...none, ip: '10.0.0.1', instanceId: 'i-1' }, 'service')).toBe('10.0.0.1');
    expect(entityKey({ ...none, instanceId: 'i-1' }, 'service')).toBe('i-1');
  });
  it('has no blank label at any granularity', () => {
    for (const kind of ['pod', 'service', 'namespace', 'az', 'vpc'] as const) {
      expect(entityKey(none, kind), kind).toBe('unknown');
    }
  });
  it('leaves the namespace out when there is none', () => {
    expect(entityKey({ ...none, podName: 'api-1' }, 'pod')).toBe('api-1');
    expect(entityKey({ serviceName: 'api' }, 'service')).toBe('api');
  });
});
it('entityKey says which cluster a pod or service is of, where the flow says it', () => {
  const e = { podNamespace: 'shop', podName: 'api-1', ip: '10.0.0.1', instanceId: 'i-1', az: 'az1', cluster: 'one' };
  expect(entityKey(e, 'pod')).toBe('shop/api-1@one');
  expect(entityKey({ ...e, serviceName: 'api' }, 'service')).toBe('shop/api@one');
  expect(entityKey(e, 'namespace')).toBe('shop');
  expect(entityKey({ ip: '10.0.0.1', cluster: 'one' }, 'service')).toBe('10.0.0.1');
  expect(entityKey({ cluster: 'one' }, 'pod')).toBe('unknown');
});
it('percentile nearest-rank + empty', () => {
  expect(percentile([],50)).toBe(0);
  expect(percentile([1,2,3,4],50)).toBe(2);
  expect(percentile([1,2,3,4],100)).toBe(4);
});
it('sumByMetric filters by metric', () => {
  const f = [{metric:'TIMEOUTS',value:3},{metric:'DATA_TRANSFERRED',value:10},{metric:'TIMEOUTS',value:2}] as FlowEdge[];
  expect(sumByMetric(f,'TIMEOUTS')).toBe(5);
});
it('groupBy', () => {
  const g = groupBy([{k:'a'},{k:'b'},{k:'a'}], x => x.k);
  expect(g.get('a')).toHaveLength(2);
});

describe('ratePerGb', () => {
  it('events per GB with 0-division guard', () => {
    expect(ratePerGb(0, 0)).toBe(0);
    expect(ratePerGb(10, 0)).toBe(0);
    expect(ratePerGb(5, 1e9)).toBeCloseTo(5, 6);   // 5 events over 1 GB
    expect(ratePerGb(2, 5e8)).toBeCloseTo(4, 6);   // 2 events over 0.5 GB
  });
});

describe('judgedRate', () => {
  it('has no rate to judge under 5 events, whatever the traffic', () => {
    expect(judgedRate(4, 1e6)).toBe(0);
    expect(judgedRate(5, 1e9)).toBe(5);
    expect(judgedRate(5, 0)).toBe(0);
  });
});

it('severityOver is critical beyond twice the threshold', () => {
  expect([20, 20.1].map((v) => severityOver(v, 10, 10e6))).toEqual(['warn', 'critical']);
});

it('severityOver is a warning at most below 10 MB', () => {
  expect(severityOver(5000, 10, 9.9e6)).toBe('warn');
});

describe('entitiesOf', () => {
  const flow = (a: FlowEdge['a'], b: FlowEdge['b'] = {}) => ({ a, b }) as FlowEdge;

  it('takes all addresses of an instance as one target, also in flows without its ID', () => {
    const { keyOf } = entitiesOf([flow({ ip: '10.0.0.1' }, { ip: '10.0.0.2', instanceId: 'i-0aa' })], [flow({ ip: '10.0.0.1', instanceId: 'i-0aa' })]);
    expect([{ ip: '10.0.0.1' }, { ip: '10.0.0.2' }, { instanceId: 'i-0aa' }, { ip: '10.0.0.3' }, {}].map(keyOf))
      .toEqual(['i-0aa', 'i-0aa', 'i-0aa', '10.0.0.3', 'unknown']);
  });

  it('leaves a Kubernetes name alone, although its pod runs on an instance', () => {
    const pod = { ip: '10.0.0.1', instanceId: 'i-0aa', podNamespace: 'shop', podName: 'cart-1' };
    const { keyOf } = entitiesOf([flow(pod)]);
    expect([pod, { ip: '10.0.0.1' }].map(keyOf)).toEqual(['shop/cart-1', '10.0.0.1']);
  });

  it('shows the address of an instance that has one, and the ID alone when it has several', () => {
    const { nameOf } = entitiesOf([
      flow({ ip: '10.0.0.1', instanceId: 'i-0aa' }, { ip: '10.0.0.2', instanceId: 'i-0bb' }), flow({ ip: '10.0.0.3', instanceId: 'i-0bb' }),
    ]);
    expect(['i-0aa', 'i-0bb', 'shop/cart', '10.0.0.9'].map(nameOf)).toEqual(['i-0aa (10.0.0.1)', 'i-0bb', 'shop/cart', '10.0.0.9']);
  });
});

it('instanceNames adds the instance to the address the lenses show, and leaves every other name', () => {
  const flow = (a: FlowEdge['a'], b: FlowEdge['b'] = {}) => ({ a, b }) as FlowEdge;
  const name = instanceNames([
    flow({ ip: '10.0.0.1' }), flow({ ip: '10.0.0.1', instanceId: 'i-0aa' }), flow({}, { ip: '10.0.0.2', instanceId: 'i-0aa' }),
    // The address of a pod is on the node, but the pod has its own name.
    flow({ ip: '10.0.0.3', instanceId: 'i-0bb', podNamespace: 'shop', podName: 'cart-1' }),
  ]);
  expect(['10.0.0.1', '10.0.0.2', '10.0.0.3', 'shop/cart-1', 'unknown'].map(name))
    .toEqual(['i-0aa (10.0.0.1)', 'i-0aa (10.0.0.2)', '10.0.0.3', 'shop/cart-1', 'unknown']);
});
