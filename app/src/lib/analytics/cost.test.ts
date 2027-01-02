import { describe, it, expect } from 'vitest';
import { bytesToUsd, costLens, monthlyCostTrend, topCostContributors } from './cost';
import type { FlowEdge } from '../types';

it('bytesToUsd bills only inter-az/vpc/region', () => {
  expect(bytesToUsd(1e9,'INTER_AZ')).toBeCloseTo(0.01);
  expect(bytesToUsd(1e9,'INTER_VPC')).toBeCloseTo(0.01);
  expect(bytesToUsd(1e9,'INTER_REGION')).toBeCloseTo(0.01);
  expect(bytesToUsd(1e9,'INTRA_AZ')).toBe(0);
  expect(bytesToUsd(1e9,'AMAZON_S3')).toBe(0);
});
it('costLens totals + region arcs', () => {
  const flows = [
    { metric:'DATA_TRANSFERRED', category:'INTER_AZ', bucket:'b1', value:2e9, a:{az:'a'}, b:{az:'b'} },
    { metric:'DATA_TRANSFERRED', category:'INTER_REGION', bucket:'b1', value:1e9,
      a:{region:'ap-northeast-2'}, b:{region:'us-east-1'} },
    { metric:'DATA_TRANSFERRED', category:'INTRA_AZ', bucket:'b1', value:5e9, a:{az:'a'}, b:{az:'a'} },
  ] as any;
  const c = costLens(flows);
  expect(c.totalUsd).toBeCloseTo(0.03);  // 2e9*.01 + 1e9*.01 (intra=0)
  expect(c.regionArcs).toContainEqual(expect.objectContaining({ from:'ap-northeast-2', to:'us-east-1' }));
  expect(c.byCategory.INTER_AZ.usd).toBeCloseTo(0.02);
});

it('topCostContributors names an instance by its ID and its address and keeps the key', () => {
  const flow = (a: FlowEdge['a'], value: number) => ({
    edgeHash: 'h', monitor: 'm', metric: 'DATA_TRANSFERRED', category: 'INTER_AZ', bucket: 'b', value, unit: 'Bytes',
    a, b: { podNamespace: 'shop', serviceName: 'cart' }, traversedConstructs: [] }) as FlowEdge;
  const rows = topCostContributors([flow({ ip: '10.0.0.1' }, 1e9), flow({ ip: '10.0.0.1', instanceId: 'i-0aa' }, 1e9)]);
  expect(rows.map((r) => [r.key, r.label])).toEqual([['10.0.0.1|shop/cart', 'i-0aa (10.0.0.1) ↔ shop/cart']]);
});

// Above 3 hours the closed hours are one row each and the newest ones rows of 5 minutes.
describe('a window with hours and 5-minute buckets', () => {
  const at = (hhmm: string) => `2027-01-02T${hhmm}:00Z`;
  const now = Date.parse(at('12:07'));
  const gb = (bucket: string, n: number) => ({
    edgeHash: 'h', monitor: 'm', metric: 'DATA_TRANSFERRED', category: 'INTER_AZ', bucket, value: n * 1e9, unit: 'Bytes', a: {}, b: {},
  }) as FlowEdge;
  // 12 GB in each hour, the last one as 12 buckets, and two buckets of the hour in progress.
  const flows = [gb(at('10:00'), 12), ...Array.from({ length: 12 }, (_, i) => gb(at(`11:${String(i * 5).padStart(2, '0')}`), 1)), gb(at('12:00'), 1), gb(at('12:05'), 1)];

  it('keeps one rate: hours are not twelve times a bucket, and the hour in progress is left out', () => {
    expect(monthlyCostTrend(flows, { buckets: 288, now }).points)
      .toEqual([{ t: at('10:00'), v: expect.closeTo(0.12 * 720) }, { t: at('11:00'), v: expect.closeTo(0.12 * 720) }]);
    expect(costLens(flows, { buckets: 288, now }).stream.map((p) => [p.t, p.values.INTER_AZ]))
      .toEqual([[at('10:00'), 12e9], [at('11:00'), 12e9]]);
  });

  it('keeps the buckets of a short window', () => {
    expect(monthlyCostTrend(flows.slice(1), { buckets: 36, now }).points).toHaveLength(14);
  });
});
