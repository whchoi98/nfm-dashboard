import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { queryFlowsByBucket, queryPodFlows } from '@/lib/ddb';
import type { FlowEdge } from '@/lib/types';
import { GET } from './route';

vi.mock('@/lib/ddb', () => ({ queryFlowsByBucket: vi.fn(), queryPodFlows: vi.fn(), recentBuckets: () => ['now'] }));
const byBucket = vi.mocked(queryFlowsByBucket);
const byPod = vi.mocked(queryPodFlows);

const pod = { podNamespace: 'db', podName: 'mysql-0' };
const flow = (monitor: string, value = 1): FlowEdge => ({
  edgeHash: 'h', monitor, metric: 'DATA_TRANSFERRED', category: 'INTRA_AZ', bucket: 'b', value, unit: 'Bytes', a: pod, b: { ip: '10.0.0.2' } });
const rows = ['nfm-eks-blue', 'nfm-eks-green', 'nfm-vpc-all'].map((m) => flow(m));
const get = async (query: string) => {
  const res = await GET(new Request(`http://x/api/flows${query}`));
  return { status: res.status, body: await res.json() };
};
const seen = async (query: string) => (await get(query)).body.flows.map((f: FlowEdge) => [f.monitor, f.a.cluster]);

beforeEach(() => {
  byBucket.mockReset().mockResolvedValue(rows);
  byPod.mockReset().mockResolvedValue(rows);
});
afterEach(() => vi.unstubAllEnvs());

it('answers the rows as they are while there is only one cluster', async () => {
  vi.stubEnv('MONITORS', 'nfm-eks-blue=blue,nfm-vpc-all');
  expect((await get('?bucket=b')).body.flows).toEqual(rows);
});

it('says the cluster of a name when there are several, and takes the rows of one with ?cluster=', async () => {
  vi.stubEnv('MONITORS', 'nfm-eks-blue=blue,nfm-eks-green=green,nfm-vpc-all');
  expect(await seen('?bucket=b')).toEqual([['nfm-eks-blue', 'blue'], ['nfm-eks-green', 'green'], ['nfm-vpc-all', undefined]]);
  expect(await seen('?bucket=b&cluster=green')).toEqual([['nfm-eks-green', undefined]]);
  expect(await seen('?bucket=b&cluster=gone')).toEqual([]);
});

it('looks through enough rows of a pod to fill the list of one cluster', async () => {
  vi.stubEnv('MONITORS', 'nfm-eks-blue=blue,nfm-eks-green=green');
  await get('?ns=db&pod=mysql-0&limit=50');
  expect(byPod).toHaveBeenLastCalledWith('db', 'mysql-0', 50);
  byPod.mockResolvedValue([...Array.from({ length: 60 }, () => flow('nfm-eks-blue')), flow('nfm-eks-green')]);
  expect(await seen('?ns=db&pod=mysql-0&limit=50&cluster=green')).toEqual([['nfm-eks-green', undefined]]);
  expect(byPod).toHaveBeenLastCalledWith('db', 'mysql-0', 1000);
});

it('cuts the rows of a bucket so that every monitor is in them, with all values of a flow, and says how many there are', async () => {
  vi.stubEnv('MONITORS', 'nfm-eks-blue=blue,nfm-eks-green=green,nfm-vpc-all');
  const edge = (monitor: string, edgeHash: string) =>
    (['DATA_TRANSFERRED', 'RETRANSMISSIONS'] as const).map((metric): FlowEdge => ({ ...flow(monitor), edgeHash, metric }));
  byBucket.mockResolvedValue([...['1', '2', '3', '4'].flatMap((h) => edge('nfm-eks-blue', h)), ...edge('nfm-eks-green', '5'), ...edge('nfm-vpc-all', '6')]);
  const { body } = await get('?bucket=b&limit=9');
  expect(body.total).toBe(12);
  expect(body.flows.map((f: FlowEdge) => `${f.monitor.slice(4)} ${f.edgeHash} ${f.metric[0]}`)).toEqual([
    'eks-blue 1 D', 'eks-blue 1 R', 'eks-blue 2 D', 'eks-blue 2 R', 'eks-green 5 D', 'eks-green 5 R', 'vpc-all 6 D', 'vpc-all 6 R']);
  expect((await get('?bucket=b&limit=12')).body).not.toHaveProperty('total');
});

it('cuts at the limit as before while there is only one cluster', async () => {
  vi.stubEnv('MONITORS', 'nfm-eks-blue=blue,nfm-vpc-all');
  expect((await get('?bucket=b&limit=2')).body).toEqual({ flows: rows.slice(0, 2) });
});

it('refuses half of a pod name', async () => {
  expect((await get('?pod=mysql-0')).status).toBe(400);
});
