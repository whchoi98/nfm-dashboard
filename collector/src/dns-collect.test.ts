import { beforeEach, expect, it } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { CloudWatchLogsClient, GetQueryResultsCommand, StartQueryCommand, StopQueryCommand } from '@aws-sdk/client-cloudwatch-logs';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { collectDns, storeDns, type CollectDnsOpts } from './dns-collect.js';
import type { FlowEdge } from './types.js';

const cw = mockClient(CloudWatchLogsClient), ddb = mockClient(DynamoDBDocumentClient);
beforeEach(() => { cw.reset(); ddb.reset(); });

const RESOLVER = '/nfm-dashboard/resolver-dns';
const coreGroup = (cluster: string) => `/aws/containerinsights/${cluster}/application`;
type Rows = Record<string, string>[];
const coreRow = (name: string, n: number, rcode = 'NOERROR') => ({ client: '10.0.1.5', name: `${name}.`, type: 'A', rcode, n: String(n) });
const resolverRow = (name: string, n: number, instance: string, rcode = 'NOERROR', answers: string[] = []) => ({
  query_name: `${name}.`, query_type: 'A', rcode, srcaddr: '10.100.1.20', instance, n: String(n), message: JSON.stringify({ answers: answers.map((Rdata) => ({ Rdata })) }) });

/** What each log group answers to the counting query; its response times come as one step. */
function logs(groups: Record<string, Rows | Error | string>) {
  cw.on(StartQueryCommand).callsFake(({ logGroupName, queryString }) => {
    const rows = groups[logGroupName];
    if (rows === undefined) throw Object.assign(new Error('no such group'), { name: 'ResourceNotFoundException' });
    if (rows instanceof Error) throw rows;
    return { queryId: `${queryString.includes('avg(dur)') ? 'latency' : 'count'} ${logGroupName}` };
  });
  cw.on(GetQueryResultsCommand).callsFake(({ queryId }) => {
    const [what, group] = queryId.split(' ');
    const rows = groups[group];
    if (typeof rows === 'string') return { status: rows };
    const found = what === 'latency' ? ((rows as Rows).length ? [{ step: '1', n: '10', mean: '0.002', top: '0.003' }] : []) : rows as Rows;
    return { status: 'Complete', results: found.map((row) => [...Object.entries(row).map(([field, value]) => ({ field, value })), { field: '@ptr', value: 'x' }]) };
  });
}
const NODES = new Map([['i-blue', 'blue'], ['i-green', 'green'], ['i-red', 'red']]);
const collect = (over: Partial<CollectDnsOpts> = {}) => collectDns(new CloudWatchLogsClient({}), {
  clusters: ['blue', 'green', 'red'], nodes: NODES, coreDnsGroups: [coreGroup('blue')], resolverGroup: RESOLVER, resolverClusters: ['green', 'red'], startTime: 0, endTime: 960, pollDelayMs: 0, ...over });

it('gives each cluster its own queries: those of its CoreDNS, else what its nodes asked the Resolver', async () => {
  logs({ [coreGroup('blue')]: [coreRow('api.shop.svc.cluster.local', 900), coreRow('x.com', 100, 'NXDOMAIN')],
    [RESOLVER]: [resolverRow('x.com', 40, 'i-blue', 'NXDOMAIN'), resolverRow('y.com', 30, 'i-green'), resolverRow('z.com', 20, 'i-red')] });
  const dns = (await collect())!;
  const domains = (cluster: string) => dns.clusters.get(cluster)!.topDomains.map((d) => `${d.name} ${d.count}`);
  expect([...dns.clusters.keys()]).toEqual(['blue', 'green', 'red']);
  expect(domains('blue')).toEqual(['api.shop.svc.cluster.local 900', 'x.com 100']);
  expect([domains('green'), domains('red')]).toEqual([['y.com 30'], ['z.com 20']]);
  expect(dns.clusters.get('blue')).toMatchObject({ enabled: true, minutes: 16, latency: { p50: 2, count: 10 }, bySource: { coredns: { count: 1000 }, resolver: { count: 40, failRate: 1 } } });
  expect(dns.clusters.get('green')).toMatchObject({ enabled: true, latency: { count: 0 }, bySource: { coredns: { count: 0 }, resolver: { count: 30 } } });
});

it('adds the clusters up without counting a forwarded query twice', async () => {
  logs({ [coreGroup('blue')]: [coreRow('x.com', 100, 'NXDOMAIN')],
    [RESOLVER]: [resolverRow('x.com', 40, 'i-blue', 'NXDOMAIN'), resolverRow('x.com', 30, 'i-green'), resolverRow('x.com', 7, 'i-alone')] });
  const { all } = (await collect())!;
  expect(all.topDomains).toEqual([{ name: 'x.com', count: 137, internal: false }]);
  expect(all.clusters).toEqual(['blue', 'green', 'red']);
  expect(all.byCluster).toEqual([
    { cluster: 'blue', source: 'coredns', count: 100, failRate: 1, p95: 2 },
    { cluster: 'green', source: 'resolver', count: 30, failRate: 0, p95: null },
    // Its VPC is logged and it asked nothing, which is not the same as not collected.
    { cluster: 'red', source: 'resolver', count: 0, failRate: null, p95: null },
    { cluster: null, source: 'resolver', count: 7, failRate: 0, p95: null },
  ]);
  expect(all.failures.map((f) => f.key).sort()).toEqual(['10.0.1.5@blue', '10.100.1.20', '10.100.1.20@green']);
});

it('leaves out a cluster of which no log tells anything', async () => {
  logs({ [coreGroup('blue')]: [], [RESOLVER]: [resolverRow('y.com', 30, 'i-green')] });
  const dns = (await collect())!;
  expect(dns.all.clusters).toEqual(['green', 'red']);
  expect(dns.clusters.has('blue')).toBe(false);
});

it('tells a cluster without a query from one without a log, also when it has no node left', async () => {
  logs({ [coreGroup('blue')]: [coreRow('x.com', 1)], [RESOLVER]: [] });
  const dns = (await collect({ nodes: new Map() }))!;
  expect(dns.all.clusters).toEqual(['blue', 'green', 'red']);
  expect(dns.clusters.get('green')).toMatchObject({ enabled: false, minutes: 16 });
});

it('says so when the log service could not list every row', async () => {
  const many = (row: (i: number) => Rows[number]) => Array.from({ length: 10000 }, (_, i) => row(i));
  logs({ [coreGroup('blue')]: [coreRow('x.com', 1)], [RESOLVER]: many((i) => resolverRow(`${i}.com`, 1, 'i-green')) });
  const resolver = (await collect())!;
  expect([resolver.all.cut, resolver.clusters.get('blue')!.cut, resolver.clusters.get('green')!.cut, resolver.clusters.get('red')!.cut]).toEqual([true, undefined, true, true]);
  logs({ [coreGroup('blue')]: many((i) => coreRow(`${i}.com`, 1)), [RESOLVER]: [resolverRow('y.com', 1, 'i-green')] });
  const core = (await collect())!;
  expect([core.all.cut, core.clusters.get('blue')!.cut, core.clusters.get('green')!.cut]).toEqual([true, true, undefined]);
  logs({ [coreGroup('blue')]: [coreRow('x.com', 1)], [RESOLVER]: [] });
  expect((await collect())!.all).not.toHaveProperty('cut');
});

it('uses the Resolver for a cluster whose CoreDNS log is gone or silent', async () => {
  const resolver = [resolverRow('x.com', 40, 'i-blue')];
  logs({ [RESOLVER]: resolver });
  expect((await collect())!.all.byCluster![0]).toMatchObject({ cluster: 'blue', source: 'resolver', count: 40 });
  logs({ [coreGroup('blue')]: [], [RESOLVER]: resolver });
  expect((await collect())!.all.byCluster![0]).toMatchObject({ cluster: 'blue', source: 'resolver', count: 40 });
});

it('names the addresses of the flows for the whole only', async () => {
  logs({ [RESOLVER]: [resolverRow('ddb.amazonaws.com', 1, 'i-green', 'NOERROR', ['52.1.2.3'])] });
  const flows = [{ edgeHash: 'e1', a: { ip: '10.100.1.20' }, b: { ip: '52.1.2.3' } }] as FlowEdge[];
  const dns = (await collect({ flows }))!;
  expect(dns.all.nameFlow).toEqual([{ ip: '52.1.2.3', name: 'ddb.amazonaws.com' }]);
  expect(dns.clusters.get('green')!.nameFlow).toEqual([]);
});

it('has no result when a query got no answer, so that a part is never shown as the whole', async () => {
  const resolver = [resolverRow('y.com', 30, 'i-green')];
  for (const broken of ['Failed', 'Timeout', new Error('Throttling')]) {
    logs({ [coreGroup('blue')]: broken, [RESOLVER]: resolver });
    expect(await collect()).toBeNull();
    logs({ [coreGroup('blue')]: [coreRow('x.com', 1)], [RESOLVER]: broken });
    expect(await collect()).toBeNull();
  }
});

it('counts in the log service, and reads the response times of the last five minutes', async () => {
  logs({ [coreGroup('blue')]: [coreRow('x.com', 1)], [RESOLVER]: [] });
  await collect();
  const asked = cw.commandCalls(StartQueryCommand).map((c) => c.args[0].input);
  expect(asked.every((q) => q.queryString!.includes('stats count(*) as n') && q.limit === 10000 && q.endTime === 960)).toBe(true);
  expect(asked.map((q) => [q.logGroupName, q.startTime])).toEqual([[RESOLVER, 0], [coreGroup('blue'), 0], [coreGroup('blue'), 660]]);
});

it('reads the lines of CoreDNS only, because the log group has those of every Pod', async () => {
  logs({ [coreGroup('blue')]: [coreRow('x.com', 1)], [RESOLVER]: [] });
  await collect();
  const core = cw.commandCalls(StartQueryCommand).map((c) => c.args[0].input).filter((q) => q.logGroupName === coreGroup('blue'));
  expect(core).toHaveLength(2);
  expect(core.every((q) => q.queryString!.startsWith('filter kubernetes.namespace_name = "kube-system" and kubernetes.container_name = "coredns"'))).toBe(true);
});

it('tells a failure from a step of the search list, in each log and cluster on its own', async () => {
  logs({ [coreGroup('blue')]: [coreRow('a.com.shop.svc.cluster.local', 30, 'NXDOMAIN'), coreRow('a.com', 10), coreRow('b.com.cluster.local', 10, 'NXDOMAIN')],
    [RESOLVER]: [resolverRow('a.com.ap-northeast-2.compute.internal', 8, 'i-green', 'NXDOMAIN'), resolverRow('a.com', 8, 'i-green'),
      resolverRow('a.com.ap-northeast-2.compute.internal', 5, 'i-red', 'NXDOMAIN'), resolverRow('b.com', 5, 'i-red')] });
  const dns = (await collect())!;
  expect(dns.all.byCluster!.map((c) => [c.cluster, c.count, c.failRate])).toEqual([['blue', 50, 0.5], ['green', 16, 0], ['red', 10, 0.5]]);
  expect(dns.clusters.get('green')!.failures).toEqual([expect.objectContaining({ nxdomain: 0, total: 8 })]);
});

it('polls until the answer is complete, and stops a query that takes too long', async () => {
  cw.on(StartQueryCommand).resolves({ queryId: 'q' });
  cw.on(GetQueryResultsCommand).resolvesOnce({ status: 'Running' }).resolvesOnce({ status: 'Running' }).resolves({ status: 'Complete', results: [] });
  expect(await collect({ coreDnsGroups: [] })).not.toBeNull();
  expect(cw.commandCalls(StopQueryCommand)).toHaveLength(0);
  cw.on(GetQueryResultsCommand).resolves({ status: 'Running' });
  cw.on(StopQueryCommand).resolves({ success: true });
  expect(await collect({ coreDnsGroups: [], maxPolls: 3 })).toBeNull();
  expect(cw.commandCalls(StopQueryCommand)).toHaveLength(1);
});

it('stores one item per cluster, and the whole last because it names the others', async () => {
  logs({ [RESOLVER]: [resolverRow('y.com', 30, 'i-green')] });
  ddb.on(PutCommand).resolves({});
  const now = new Date('2027-01-01T00:00:00Z');
  await storeDns(DynamoDBDocumentClient.from(new DynamoDBClient({})), 'meta', (await collect())!, now);
  const items = ddb.commandCalls(PutCommand).map((c) => c.args[0].input.Item!);
  expect(items.map((i) => [i.pk, i.sk])).toEqual([['DNS#latest', 'green'], ['DNS#latest', 'red'], ['DNS#latest', 'all']]);
  expect(items[0]).toMatchObject({ cycleTs: now.toISOString(), dns: { topDomains: [{ name: 'y.com', count: 30 }] } });
  // A cluster that is not collected any more disappears; the whole stays as the last good one.
  expect(items.map((i) => i.ttl)).toEqual([now.getTime() / 1000 + 7 * 86400, now.getTime() / 1000 + 7 * 86400, undefined]);
});

it('keeps the stored figures when no log had a query', async () => {
  logs({ [RESOLVER]: [] });
  await storeDns(DynamoDBDocumentClient.from(new DynamoDBClient({})), 'meta', (await collect())!, new Date());
  expect(ddb.commandCalls(PutCommand)).toHaveLength(0);
});

it('stores the other items when one cannot be written, and reports it', async () => {
  logs({ [RESOLVER]: [resolverRow('y.com', 30, 'i-green')] });
  ddb.on(PutCommand).callsFake(({ Item }) => { if (Item.sk === 'green') throw new Error('Item size has exceeded'); return {}; });
  await expect(storeDns(DynamoDBDocumentClient.from(new DynamoDBClient({})), 'meta', (await collect())!, new Date())).rejects.toThrow('Item size has exceeded');
  expect(ddb.commandCalls(PutCommand).map((c) => c.args[0].input.Item!.sk)).toEqual(['green', 'red', 'all']);
});
