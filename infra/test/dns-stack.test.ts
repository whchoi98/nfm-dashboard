import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { CLUSTER_VPCS, DnsStack } from '../lib/dns-stack';

const template = () => Template.fromStack(new DnsStack(new App({ context: { imageTag: 'unused' } }), 'T',
  { env: { account: '123456789012', region: 'ap-northeast-2' } }));
const ASSOCIATION = 'AWS::Route53Resolver::ResolverQueryLoggingConfigAssociation';

it('creates the resolver query-log config and its log group', () => {
  const t = template();
  t.hasResourceProperties('AWS::Logs::LogGroup', { LogGroupName: '/nfm-dashboard/resolver-dns', RetentionInDays: 7 });
  t.resourceCountIs('AWS::Route53Resolver::ResolverQueryLoggingConfig', 1);
});

it('logs the VPC of every configured cluster, and a shared VPC once', () => {
  const { nfmMonitors } = JSON.parse(readFileSync(join(__dirname, '../cdk.json'), 'utf8')).context as { nfmMonitors: string };
  const clusters = nfmMonitors.split(',').map((m) => m.split('=')[1]).filter(Boolean);
  expect(Object.keys(CLUSTER_VPCS).sort()).toEqual(clusters.sort());
  const logged = Object.values(template().findResources(ASSOCIATION)).map((r) => r.Properties.ResourceId as string);
  expect(logged.sort()).toEqual([...new Set(Object.values(CLUSTER_VPCS))].sort());
});

it('keeps the association that exists: a new name would ask for the same VPC twice', () => {
  expect(template().findResources(ASSOCIATION).ResolverQlcAssoc.Properties.ResourceId).toBe(CLUSTER_VPCS.GPU01);
});

it('creates the coredns-log enable lambda + custom resource, which must not run again', () => {
  const t = template();
  t.hasResourceProperties('AWS::Lambda::Function', {
    FunctionName: 'nfm-dashboard-coredns-log', Handler: 'enable_coredns_log.handler' });
  // Another version turns the CoreDNS log on in every cluster, which costs money by the query.
  t.hasResourceProperties('AWS::CloudFormation::CustomResource', { Version: '1' });
});
