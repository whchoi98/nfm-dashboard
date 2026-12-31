import { it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { AppStack } from '../lib/app-stack';
import { EksAppStack } from '../lib/eks-app-stack';

const env = { account: '123456789012', region: 'ap-northeast-2' };
const template = () => Template.fromStack(new EksAppStack(new App(), 'E', { env }));

const PRIVATE_SUBNETS = ['subnet-0cf192f7718374fc6', 'subnet-0559928fa7c135be4',
  'subnet-0657e5cee50ef1644', 'subnet-096951b8d12a462ee'];
const NODE_SG = 'sg-0838bf952d03658e0';
const VPC_ORIGIN_SG = 'sg-0b15882a7cdbe4ca3';

const only = (t: Template, type: string) => {
  const found = Object.entries(t.findResources(type));
  expect(found).toHaveLength(1);
  const [id, resource] = found[0];
  return { id, props: resource.Properties };
};

/** Statements of every policy attached to the role with this logical id. */
const statementsOf = (t: Template, roleId: string) =>
  Object.values(t.findResources('AWS::IAM::Policy'))
    .filter((p) => p.Properties.Roles.some((r: { Ref?: string }) => r.Ref === roleId))
    .flatMap((p) => p.Properties.PolicyDocument.Statement as Array<{ Action: string | string[]; Resource?: unknown }>);

const podStatements = () => {
  const t = template();
  const roleId = only(t, 'AWS::EKS::PodIdentityAssociation').props.RoleArn['Fn::GetAtt'][0];
  return statementsOf(t, roleId);
};

const DYNAMO_WRITE = ['dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem',
  'dynamodb:BatchWriteItem'];

it('ALB is internal, in the four private subnets, protected, idle 120 s', () => {
  template().hasResourceProperties('AWS::ElasticLoadBalancingV2::LoadBalancer', {
    Scheme: 'internal',
    Subnets: PRIVATE_SUBNETS,
    LoadBalancerAttributes: Match.arrayWith([
      { Key: 'deletion_protection.enabled', Value: 'true' },
      { Key: 'idle_timeout.timeout_seconds', Value: '120' }]) });
});

it('only CloudFront VPC origins reach the ALB and only this ALB reaches the pods on 3000', () => {
  const t = template();
  const albSg = only(t, 'AWS::EC2::SecurityGroup');
  const albSgId = { 'Fn::GetAtt': [albSg.id, 'GroupId'] };
  expect(albSg.props.VpcId).toBe('vpc-02639535ebfce45b3');
  expect(albSg.props.SecurityGroupIngress).toBeUndefined();
  expect(only(t, 'AWS::ElasticLoadBalancingV2::LoadBalancer').props.SecurityGroups).toEqual([albSgId]);

  const rules = Object.values(t.findResources('AWS::EC2::SecurityGroupIngress')).map((r) => r.Properties);
  expect(rules).toHaveLength(2);
  for (const rule of rules) {
    expect(rule.CidrIp).toBeUndefined();
    expect(rule.CidrIpv6).toBeUndefined();
  }
  expect(rules).toEqual(expect.arrayContaining([
    expect.objectContaining({ GroupId: albSgId, SourceSecurityGroupId: VPC_ORIGIN_SG,
      IpProtocol: 'tcp', FromPort: 80, ToPort: 80 }),
    expect.objectContaining({ GroupId: NODE_SG, SourceSecurityGroupId: albSgId,
      IpProtocol: 'tcp', FromPort: 3000, ToPort: 3000 }),
  ]));
  // The node group is shared by the whole cluster: this one rule is all the stack may do to it.
  t.resourceCountIs('AWS::EC2::SecurityGroupEgress', 0);
  expect(JSON.stringify(t.toJSON()).split(NODE_SG)).toHaveLength(2);
});

it('the ALB depends on both ingress rules, so a failed stack deletion leaves them in place', () => {
  const t = template();
  const rules = Object.keys(t.findResources('AWS::EC2::SecurityGroupIngress'));
  const alb = Object.values(t.findResources('AWS::ElasticLoadBalancingV2::LoadBalancer'))[0];
  expect(rules).toHaveLength(2);
  expect(alb.DependsOn).toEqual(expect.arrayContaining(rules));
});

it('target group: ip, 3000, /api/health, 15 s x 5, healthy 2, deregistration 300 s', () => {
  const t = template();
  const tg = only(t, 'AWS::ElasticLoadBalancingV2::TargetGroup');
  expect(tg.props).toMatchObject({
    TargetType: 'ip', Port: 3000, Protocol: 'HTTP', VpcId: 'vpc-02639535ebfce45b3',
    HealthCheckPath: '/api/health', Matcher: { HttpCode: '200' },
    HealthCheckIntervalSeconds: 15, UnhealthyThresholdCount: 5, HealthyThresholdCount: 2 });
  expect(tg.props.TargetGroupAttributes).toContainEqual(
    { Key: 'deregistration_delay.timeout_seconds', Value: '300' });
  expect(tg.props.Targets).toBeUndefined(); // pods register through a TargetGroupBinding
  t.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', {
    Port: 80, Protocol: 'HTTP',
    DefaultActions: [{ Type: 'forward', TargetGroupArn: { Ref: tg.id } }] });
  t.hasOutput('TargetGroupArn', { Value: { Ref: tg.id } });
});

it('VPC origin talks http on port 80', () => {
  const t = template();
  const alb = only(t, 'AWS::ElasticLoadBalancingV2::LoadBalancer');
  t.hasResourceProperties('AWS::CloudFront::VpcOrigin', {
    VpcOriginEndpointConfig: Match.objectLike({
      Arn: { Ref: alb.id }, OriginProtocolPolicy: 'http-only', HTTPPort: 80 }) });
});

it('pod identity binds nfm-dashboard/nfm-dashboard on icn-eks-01', () => {
  const t = template();
  const role = only(t, 'AWS::IAM::Role');
  t.hasResourceProperties('AWS::EKS::PodIdentityAssociation', {
    ClusterName: 'icn-eks-01', Namespace: 'nfm-dashboard', ServiceAccount: 'nfm-dashboard',
    RoleArn: { 'Fn::GetAtt': [role.id, 'Arn'] } });
  const trust: Array<{ Action: string | string[]; Principal: unknown }> =
    role.props.AssumeRolePolicyDocument.Statement;
  for (const s of trust) expect(s.Principal).toEqual({ Service: 'pods.eks.amazonaws.com' });
  expect(trust.flatMap((s) => s.Action).sort()).toEqual(['sts:AssumeRole', 'sts:TagSession']);
  expect(role.props.ManagedPolicyArns).toBeUndefined();
});

/** The table of the incidents, which people write to from the page (ADR-021). */
const forIncidents = (s: { Resource?: unknown }) => JSON.stringify(s.Resource).includes('table/nfm-incidents');

it('the pod role reads and writes the incidents, deletes none and cannot write to another table', () => {
  const statements = podStatements();
  expect(statements.filter(forIncidents)).toEqual([{
    Effect: 'Allow',
    Action: ['dynamodb:GetItem', 'dynamodb:BatchGetItem', 'dynamodb:Query', 'dynamodb:PutItem', 'dynamodb:UpdateItem'],
    Resource: ['table/nfm-incidents', 'table/nfm-incidents/index/byMonth'].map((r) => `arn:aws:dynamodb:ap-northeast-2:123456789012:${r}`),
  }]);
  const others = statements.filter((s) => !forIncidents(s)).flatMap((s) => s.Action);
  expect(others).toContain('dynamodb:Query');
  expect(others.filter((a) => /^dynamodb:(\*|Put|Update|Delete|BatchWrite)/.test(a))).toEqual([]);
});

it('the pod role has every other statement of the ECS task role', () => {
  const app = Template.fromStack(new AppStack(new App({ context: { imageTag: 'test' } }), 'T', { env }));
  const taskRoleId = only(app, 'AWS::ECS::TaskDefinition').props.TaskRoleArn['Fn::GetAtt'][0];
  const task = statementsOf(app, taskRoleId);
  expect(task.flatMap((s) => s.Action)).toEqual(expect.arrayContaining(DYNAMO_WRITE));
  // The task role is the way back without the incidents: it has no statement for their table.
  expect(task.filter(forIncidents)).toEqual([]);
  expect(podStatements().filter((s) => !forIncidents(s))).toEqual(task.map((s) => Array.isArray(s.Action)
    ? { ...s, Action: s.Action.filter((a) => !DYNAMO_WRITE.includes(a)) }
    : s));
});
