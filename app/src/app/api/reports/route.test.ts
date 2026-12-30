import { beforeEach, expect, it, vi } from 'vitest';
import type { FlowEdge } from '@/lib/types';
import { getFlowsWindowPair } from '@/lib/ddb';
import { GET } from './route';

vi.mock('@/lib/ddb', () => ({ getFlowsWindowPair: vi.fn() }));
vi.mock('@/lib/cw-metrics', () => ({ getNfmMetrics: vi.fn(async () => ({})) }));

const read = vi.mocked(getFlowsWindowPair);

const service = { podNamespace: 'shop', serviceName: 'cart' };
const at = (i: number) => new Date(Date.parse('2026-12-30T10:00:00Z') + i * 300_000).toISOString();
const flow = (value: number, bucket = at(0)): FlowEdge => ({
  edgeHash: 'h', monitor: 'm', metric: 'DATA_TRANSFERRED', category: 'INTRA_AZ', bucket,
  value, unit: '', a: service, b: service, traversedConstructs: [] });
/** The window's total plus empty rows, so that it covers `parts` 5-minute parts. */
const window_ = (value: number, parts = 12) =>
  [flow(value), ...Array.from({ length: parts }, (_, i) => flow(0, at(i)))];
const body = async () => (await GET()).json();

beforeEach(() => read.mockReset());

it('reports the spikes of two complete hours', async () => {
  read.mockResolvedValue({ current: window_(1e9), prior: window_(200e6) });
  const report = await body();
  expect(report.anomalies.map((a: { kind: string }) => a.kind)).toEqual(['spike']);
  expect(report).not.toHaveProperty('insufficientPrior');
});

it('reports no spike and says so when the hours cannot be compared', async () => {
  read.mockResolvedValue({ current: window_(1e9), prior: window_(200e6, 4) });
  const report = await body();
  expect(report.anomalies).toEqual([]);
  expect(report.insufficientPrior).toBe(true);
});
