import { expect, it } from 'vitest';
import { markSearched } from './dns-search.js';
import type { DnsRecord } from './dns-parse.js';

const asked = (name: string, rcode = 'NXDOMAIN', clientIp = '10.0.1.5'): DnsRecord => ({ source: 'coredns', clientIp, name, qtype: 'A', rcode, count: 1, answerIps: [] });
const searched = (...records: DnsRecord[]) => markSearched(records).filter((r) => r.searched).map((r) => r.name);

it('knows the names that a Pod tries on the way to the one that exists', () => {
  const steps = ['api.example.com.shop.svc.cluster.local', 'api.example.com.svc.cluster.local', 'api.example.com.cluster.local', 'api.example.com.ap-northeast-2.compute.internal'];
  expect(searched(...steps.map((name) => asked(name)), asked('api.example.com', 'NOERROR'))).toEqual(steps);
  expect(searched(asked('api.example.com.ec2.internal'), asked('api.example.com', 'NOERROR'))).toEqual(['api.example.com.ec2.internal']);
});

it('leaves the last try of a name that does not exist as the failure', () => {
  expect(searched(asked('gone.example.com.shop.svc.cluster.local'), asked('gone.example.com.cluster.local'), asked('gone.example.com')))
    .toEqual(['gone.example.com.shop.svc.cluster.local', 'gone.example.com.cluster.local']);
});

it('follows the search also when a service is found on the way', () => {
  expect(searched(asked('agent.monitoring.shop.svc.cluster.local'), asked('agent.monitoring.svc.cluster.local', 'NOERROR'))).toEqual(['agent.monitoring.shop.svc.cluster.local']);
  expect(searched(asked('agent.monitoring.svc.shop.svc.cluster.local'), asked('agent.monitoring.svc.svc.cluster.local'), asked('agent.monitoring.svc.cluster.local', 'NOERROR')))
    .toEqual(['agent.monitoring.svc.shop.svc.cluster.local', 'agent.monitoring.svc.svc.cluster.local']);
});

it('keeps what was not tried any further, and every other answer, as it is', () => {
  // A whole name of a service that is gone: nobody asked for a shorter one afterwards.
  expect(searched(asked('db.shop.svc.cluster.local'), asked('ip-10-0-1-2.ap-northeast-2.compute.internal'), asked('other.com'))).toEqual([]);
  expect(searched(asked('api.example.com.cluster.local', 'SERVFAIL'), asked('api.example.com', 'NOERROR'))).toEqual([]);
  // The order counts: a name without anything added comes last.
  expect(searched(asked('api.example.com'), asked('api.example.com.cluster.local', 'NOERROR'))).toEqual([]);
});

it('does not take the search of one Pod for that of another', () => {
  // The first Pod asks for a service that is gone; the other one only looks for a short name that is the same.
  const gone = asked('redis.shop.svc.cluster.local', 'NXDOMAIN', '10.0.1.5');
  const other = [asked('redis.web.svc.cluster.local', 'NXDOMAIN', '10.0.2.9'), asked('redis', 'NXDOMAIN', '10.0.2.9')];
  expect(searched(gone, ...other)).toEqual(['redis.web.svc.cluster.local']);
});

it('follows a search through the Resolver log, where the client is any Pod of CoreDNS', () => {
  const passedOn = (name: string, rcode: string, clientIp: string): DnsRecord => ({ ...asked(name, rcode, clientIp), source: 'resolver' });
  expect(searched(passedOn('api.example.com.ec2.internal', 'NXDOMAIN', '10.0.1.20'), passedOn('api.example.com', 'NOERROR', '10.0.3.20')))
    .toEqual(['api.example.com.ec2.internal']);
});
