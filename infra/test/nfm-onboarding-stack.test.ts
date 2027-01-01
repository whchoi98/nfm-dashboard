import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { expect, it } from 'vitest';
import { NfmOnboardingStack } from '../lib/nfm-onboarding-stack';

const clustersOf = (context: Record<string, string>) => {
  const t = Template.fromStack(new NfmOnboardingStack(new App({ context }), 'T', { env: { account: '123456789012', region: 'ap-northeast-2' } }));
  return Object.values(t.findResources('AWS::CloudFormation::CustomResource'))[0].Properties.Clusters;
};

it('onboards the clusters of the configuration and no other cluster of the account', () => {
  expect(clustersOf({ nfmMonitors: 'nfm-eks-one=one=nfm-vpc-all,nfm-eks-two=two,nfm-vpc-all=' })).toEqual(['one', 'two']);
  expect(clustersOf({})).toEqual([]);
});

it('the configuration names a monitor after its cluster, and the monitor that contains it exists', () => {
  const { nfmMonitors } = JSON.parse(readFileSync(join(__dirname, '../cdk.json'), 'utf8')).context as { nfmMonitors: string };
  const monitors = nfmMonitors.split(',').map((m) => m.split('='));
  const names = monitors.map(([name]) => name);
  expect(new Set(names).size).toBe(names.length);
  for (const [name, cluster, within] of monitors) {
    if (cluster) expect(name).toBe(`nfm-eks-${cluster}`);
    if (within) expect(names).toContain(within);
  }
  expect(monitors.map(([, cluster]) => cluster).filter(Boolean).sort()).toEqual(
    ['GPU01', 'eks-test-01', 'eksworkshop', 'icn-eks-01', 'mesh-test-c1', 'mesh-test-c2', 'mesh-test-c3', 'ow-on-gpu']);
});
