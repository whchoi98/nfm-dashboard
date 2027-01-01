import { expect, it } from 'vitest';
import { CORE_LINE, coreRecord, latencyStep, resolverRecord } from './dns-parse.js';

const line = (name: string, rcode: string, duration: string) =>
  `[INFO] 10.0.1.5:34953 - 42 "A IN ${name} udp 63 false 512" ${rcode} qr,aa,rd 106 ${duration}`;

it('CORE_LINE finds the parts of a CoreDNS query line, plain and inside the JSON of Container Insights', () => {
  const plain = line('api.shop.svc.cluster.local.', 'NOERROR', '0.000342s');
  const expected = { client: '10.0.1.5', type: 'A', name: 'api.shop.svc.cluster.local.', rcode: 'NOERROR', dur: '0.000342' };
  expect({ ...CORE_LINE.exec(plain)!.groups }).toEqual(expected);
  expect({ ...CORE_LINE.exec(JSON.stringify({ log: plain, kubernetes: { container_name: 'coredns' } }))!.groups }).toEqual(expected);
  expect(CORE_LINE.exec(line('nope.internal.', 'NXDOMAIN', '0.001s'))!.groups!.rcode).toBe('NXDOMAIN');
  expect(CORE_LINE.exec('[INFO] plugin/reload: Running configuration MD5 = abc')).toBeNull();
});

it('coreRecord reads a counted row', () => {
  expect(coreRecord({ client: '10.0.1.5', name: 'api.shop.svc.cluster.local.', type: 'A', rcode: 'NXDOMAIN', n: '43530' }, 'blue'))
    .toEqual({ source: 'coredns', cluster: 'blue', clientIp: '10.0.1.5', name: 'api.shop.svc.cluster.local', qtype: 'A', rcode: 'NXDOMAIN', count: 43530, answerIps: [] });
  expect(coreRecord({ n: '3' }, 'blue')).toBeNull();
});

it('resolverRecord reads a counted row with the answers of its last query', () => {
  const row = { query_name: 'ddb.ap-northeast-2.amazonaws.com.', query_type: 'A', rcode: 'NOERROR', srcaddr: '10.100.1.20', instance: 'i-abc', n: '7',
    message: JSON.stringify({ answers: [{ Rdata: '52.1.2.3' }, { Rdata: '52.1.2.4' }] }) };
  const record = { source: 'resolver', clientIp: '10.100.1.20', srcId: 'i-abc', name: 'ddb.ap-northeast-2.amazonaws.com', qtype: 'A', rcode: 'NOERROR',
    count: 7, answerIps: ['52.1.2.3', '52.1.2.4'] };
  expect(resolverRecord(row, 'blue')).toEqual({ ...record, cluster: 'blue' });
  // The answers are only there to name an address: without them the query still counts.
  expect(resolverRecord({ ...row, message: 'cut off {' })).toEqual({ ...record, answerIps: [] });
  expect(resolverRecord({ n: '1' })).toBeNull();
});

it('latencyStep reads seconds as milliseconds', () => {
  expect(latencyStep({ step: '83', n: '19600', mean: '0.00006413', top: '0.00006568' })).toEqual({ ms: expect.closeTo(0.06413, 8), max: expect.closeTo(0.06568, 8), count: 19600 });
  expect(latencyStep({ n: '2' })).toBeNull();
});
