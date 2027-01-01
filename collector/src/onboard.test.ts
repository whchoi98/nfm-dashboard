import { it, expect, beforeEach } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { EC2Client, DescribeInstancesCommand, CreateTagsCommand } from '@aws-sdk/client-ec2';
import { IAMClient, ListAttachedRolePoliciesCommand, AttachRolePolicyCommand,
  GetInstanceProfileCommand } from '@aws-sdk/client-iam';
import { clusterNodes, discoverOnboarding } from './onboard.js';

const ec2 = mockClient(EC2Client), iam = mockClient(IAMClient);
beforeEach(() => { ec2.reset(); iam.reset(); });

it('tags untagged standalone instances and attaches publish policy', async () => {
  ec2.on(DescribeInstancesCommand).resolves({ Reservations: [{ Instances: [
    { InstanceId: 'i-eks', Tags: [{ Key: 'kubernetes.io/cluster/demo', Value: 'owned' }],
      IamInstanceProfile: { Arn: 'arn:aws:iam::1:instance-profile/eksrole' }, State: { Name: 'running' } },
    { InstanceId: 'i-solo', Tags: [{ Key: 'Name', Value: 'redis' }],
      IamInstanceProfile: { Arn: 'arn:aws:iam::1:instance-profile/solorole-profile' }, State: { Name: 'running' } },
  ] }] });
  ec2.on(CreateTagsCommand).resolves({});
  iam.on(GetInstanceProfileCommand).resolves({ InstanceProfile: { Roles: [{ RoleName: 'solorole-actual-role' }] } } as any);
  iam.on(ListAttachedRolePoliciesCommand).resolves({ AttachedPolicies: [] });
  iam.on(AttachRolePolicyCommand).resolves({});
  const cov = await discoverOnboarding(new EC2Client({}), new IAMClient({}));
  expect(cov.eksNodeCount).toBe(1);
  expect(cov.standalone).toHaveLength(1);
  expect(cov.standalone[0]).toMatchObject({ instanceId: 'i-solo', tagged: true,
    roleName: 'solorole-actual-role', policyAttached: true });
  expect(ec2.commandCalls(CreateTagsCommand)).toHaveLength(1);
  expect(iam.commandCalls(AttachRolePolicyCommand)).toHaveLength(1);
  expect(iam.commandCalls(AttachRolePolicyCommand)[0].args[0].input).toMatchObject({
    RoleName: 'solorole-actual-role' });
});

it('skips already-tagged instances (idempotent)', async () => {
  ec2.on(DescribeInstancesCommand).resolves({ Reservations: [{ Instances: [
    { InstanceId: 'i-done', Tags: [{ Key: 'NfmAgent', Value: 'managed' }],
      IamInstanceProfile: { Arn: 'arn:aws:iam::1:instance-profile/r' }, State: { Name: 'running' } } ] }] });
  iam.on(GetInstanceProfileCommand).resolves({ InstanceProfile: { Roles: [{ RoleName: 'r' }] } } as any);
  iam.on(ListAttachedRolePoliciesCommand).resolves({ AttachedPolicies: [
    { PolicyArn: 'arn:aws:iam::aws:policy/CloudWatchNetworkFlowMonitorAgentPublishPolicy' }] });
  const cov = await discoverOnboarding(new EC2Client({}), new IAMClient({}));
  expect(ec2.commandCalls(CreateTagsCommand)).toHaveLength(0);
  expect(iam.commandCalls(AttachRolePolicyCommand)).toHaveLength(0);
  expect(cov.standalone[0].tagged).toBe(true);
});

it('reports policyAttached false without throwing when GetInstanceProfile fails', async () => {
  ec2.on(DescribeInstancesCommand).resolves({ Reservations: [{ Instances: [
    { InstanceId: 'i-badprofile', Tags: [{ Key: 'Name', Value: 'app' }],
      IamInstanceProfile: { Arn: 'arn:aws:iam::1:instance-profile/ghost-profile' }, State: { Name: 'running' } },
  ] }] });
  ec2.on(CreateTagsCommand).resolves({});
  iam.on(GetInstanceProfileCommand).rejects(new Error('NoSuchEntity'));
  const cov = await discoverOnboarding(new EC2Client({}), new IAMClient({}));
  expect(cov.standalone).toHaveLength(1);
  expect(cov.standalone[0]).toMatchObject({ instanceId: 'i-badprofile', policyAttached: false, roleName: undefined });
  expect(iam.commandCalls(AttachRolePolicyCommand)).toHaveLength(0);
});

it('caches instance profile lookups for repeated profile ARNs', async () => {
  ec2.on(DescribeInstancesCommand).resolves({ Reservations: [{ Instances: [
    { InstanceId: 'i-solo1', Tags: [{ Key: 'Name', Value: 'app1' }],
      IamInstanceProfile: { Arn: 'arn:aws:iam::1:instance-profile/solorole-profile' }, State: { Name: 'running' } },
    { InstanceId: 'i-solo2', Tags: [{ Key: 'Name', Value: 'app2' }],
      IamInstanceProfile: { Arn: 'arn:aws:iam::1:instance-profile/solorole-profile' }, State: { Name: 'running' } },
  ] }] });
  ec2.on(CreateTagsCommand).resolves({});
  iam.on(GetInstanceProfileCommand).resolves({ InstanceProfile: { Roles: [{ RoleName: 'solorole-actual-role' }] } } as any);
  iam.on(ListAttachedRolePoliciesCommand).resolves({ AttachedPolicies: [] });
  iam.on(AttachRolePolicyCommand).resolves({});
  const cov = await discoverOnboarding(new EC2Client({}), new IAMClient({}));
  expect(cov.standalone).toHaveLength(2);
  expect(cov.standalone[0]).toMatchObject({ instanceId: 'i-solo1', roleName: 'solorole-actual-role' });
  expect(cov.standalone[1]).toMatchObject({ instanceId: 'i-solo2', roleName: 'solorole-actual-role' });
  expect(iam.commandCalls(GetInstanceProfileCommand)).toHaveLength(1);
});

it('counts the nodes per cluster', async () => {
  const node = (id: string, cluster: string) => ({ InstanceId: id, Tags: [{ Key: `kubernetes.io/cluster/${cluster}`, Value: 'owned' }, { Key: 'Name', Value: id }] });
  ec2.on(DescribeInstancesCommand).resolves({ Reservations: [{ Instances: [node('i-1', 'one'), node('i-2', 'two')] }, { Instances: [node('i-3', 'one')] }] });
  const { eksNodeCount, eksClusters } = await discoverOnboarding(new EC2Client({}), new IAMClient({}));
  expect({ eksNodeCount, eksClusters }).toEqual({ eksNodeCount: 3, eksClusters: { one: 2, two: 1 } });
});

it('clusterNodes: the cluster and the VPC of every node, over all pages', async () => {
  const node = (id: string, cluster: string, vpc?: string) => ({ InstanceId: id, VpcId: vpc, Tags: [{ Key: 'Name', Value: id }, { Key: `kubernetes.io/cluster/${cluster}`, Value: 'owned' }] });
  ec2.on(DescribeInstancesCommand).resolvesOnce({ NextToken: 'more', Reservations: [{ Instances: [node('i-1', 'one', 'vpc-1')] }] })
    .resolves({ Reservations: [{ Instances: [node('i-2', 'two', 'vpc-1')] }, { Instances: [node('i-gone', 'one')] }] });
  expect(Object.fromEntries(await clusterNodes(new EC2Client({})))).toEqual({
    'i-1': { cluster: 'one', vpc: 'vpc-1' }, 'i-2': { cluster: 'two', vpc: 'vpc-1' }, 'i-gone': { cluster: 'one', vpc: undefined } });
  const asked = ec2.commandCalls(DescribeInstancesCommand).map((c) => c.args[0].input);
  // No filter for the state: a node that has just stopped asked during these minutes as well.
  expect(asked[0].Filters).toEqual([{ Name: 'tag-key', Values: ['kubernetes.io/cluster/*'] }]);
  expect(asked[1].NextToken).toBe('more');
  expect(ec2.commandCalls(CreateTagsCommand)).toHaveLength(0);
});
