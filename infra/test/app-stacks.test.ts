import { it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildAppStacks } from '../lib/app-stacks';

const env = { account: '123456789012', region: 'ap-northeast-2' };

// Unit tests never read cdk.json: context is exactly what is passed here.
function build(context: Record<string, unknown>) {
  const app = new App({ context: { imageTag: 'test', ...context } });
  return buildAppStacks(app, env);
}

type Json = Record<string, any>;
const json = (stack: Parameters<typeof Template.fromStack>[0]): Json => Template.fromStack(stack).toJSON();

const resources = (t: Json, type: string): Json[] =>
  Object.values<Json>(t.Resources).filter((r) => r.Type === type);

const distribution = (t: Json): Json => {
  const found = resources(t, 'AWS::CloudFront::Distribution');
  expect(found).toHaveLength(1);
  return found[0].Properties.DistributionConfig;
};

const exportNames = (target: string): string[] =>
  Object.values<Json>(json(build({ originTarget: target }).app).Outputs)
    .flatMap((o) => (o.Export ? [o.Export.Name as string] : []))
    .sort();

const importsIn = (value: unknown): string[] => {
  if (!value || typeof value !== 'object') return [];
  const own = (value as Json)['Fn::ImportValue'];
  return own ? [own] : Object.values(value).flatMap(importsIn);
};

/** The value the exporting stack publishes under the name `importValue` asks for. */
const exported = (t: Json, importValue: Json) => {
  const output = Object.values<Json>(t.Outputs)
    .find((o) => o.Export?.Name === importValue['Fn::ImportValue']);
  expect(output, JSON.stringify(importValue)).toBeDefined();
  return output!.Value;
};

const idOf = (t: Json, type: string): string => {
  const ids = Object.keys(t.Resources).filter((id) => t.Resources[id].Type === type);
  expect(ids).toHaveLength(1);
  return ids[0];
};

/** Everything of a distribution except the origins and the ids that point at them. */
const withoutOrigins = (config: Json) => {
  const { Origins: _, ...rest } = config;
  return JSON.parse(JSON.stringify(rest, (key, value) => (key === 'TargetOriginId' ? undefined : value)));
};

it("originTarget 'ecs' keeps the public ALB as the only origin", () => {
  const stacks = build({ originTarget: 'ecs' });
  const t = json(stacks.app);
  const origins = distribution(t).Origins;
  expect(origins).toHaveLength(1);
  expect(origins[0].CustomOriginConfig).toMatchObject({ OriginProtocolPolicy: 'http-only',
    OriginReadTimeout: 60, OriginKeepaliveTimeout: 60 });
  expect(origins[0].VpcOriginConfig).toBeUndefined();
  expect(origins[0].DomainName).toEqual(
    { 'Fn::GetAtt': [idOf(t, 'AWS::ElasticLoadBalancingV2::LoadBalancer'), 'DNSName'] });
  expect(stacks.app.dependencies).not.toContain(stacks.eks);
  expect(importsIn(t)).toEqual([]);
});

it("originTarget 'eks' uses the VPC origin with 60 s read and keepalive and the X-Origin-Verify header", () => {
  const stacks = build({ originTarget: 'eks' });
  const t = json(stacks.app);
  const eks = json(stacks.eks);
  const origins = distribution(t).Origins;
  expect(origins).toHaveLength(1);
  expect(origins[0].CustomOriginConfig).toBeUndefined();
  const { VpcOriginId, ...timeouts } = origins[0].VpcOriginConfig;
  expect(timeouts).toEqual({ OriginReadTimeout: 60, OriginKeepaliveTimeout: 60 });
  expect(exported(eks, VpcOriginId)).toEqual(
    { 'Fn::GetAtt': [idOf(eks, 'AWS::CloudFront::VpcOrigin'), 'Id'] });
  expect(exported(eks, origins[0].DomainName)).toEqual(
    { 'Fn::GetAtt': [idOf(eks, 'AWS::ElasticLoadBalancingV2::LoadBalancer'), 'DNSName'] });
  const header = distribution(json(build({ originTarget: 'ecs' }).app)).Origins[0].OriginCustomHeaders;
  expect(header[0].HeaderName).toBe('X-Origin-Verify');
  expect(JSON.stringify(header[0].HeaderValue)).toContain('{{resolve:secretsmanager:');
  expect(origins[0].OriginCustomHeaders).toEqual(header);
  // The ECS service and its ALB stay until the last step of the migration.
  expect(resources(t, 'AWS::ECS::Service')).toHaveLength(1);
  expect(resources(t, 'AWS::ElasticLoadBalancingV2::LoadBalancer')).toHaveLength(1);
});

it('the alias, certificate and behaviors are the same for both targets', () => {
  const ecs = distribution(json(build({ originTarget: 'ecs' }).app));
  const eks = distribution(json(build({ originTarget: 'eks' }).app));
  expect(eks.Aliases).toEqual(['nfm.whchoi.net']);
  const { Origins: ecsOrigins, ...ecsRest } = ecs;
  const { Origins: eksOrigins, ...eksRest } = eks;
  expect(eksRest).toEqual(ecsRest);
});

it('App keeps the three exports Ops imports, whichever target is selected', () => {
  expect(exportNames('ecs')).toHaveLength(3);
  expect(exportNames('eks')).toEqual(exportNames('ecs'));
  expect([...new Set(importsIn(json(build({ originTarget: 'ecs' }).ops)))].sort())
    .toEqual(exportNames('ecs'));
});

it("Ops watches the EKS ALB and target group when originTarget is 'eks'", () => {
  const stacks = build({ originTarget: 'eks' });
  const ops = json(stacks.ops);
  const eks = json(stacks.eks);
  const alarms = resources(ops, 'AWS::CloudWatch::Alarm').map((a) => a.Properties);
  const dimension = (metric: string, name: string) =>
    alarms.find((a) => a.MetricName === metric)!.Dimensions.find((d: Json) => d.Name === name).Value;

  const alb = idOf(eks, 'AWS::ElasticLoadBalancingV2::LoadBalancer');
  expect(exported(eks, dimension('HTTPCode_ELB_5XX_Count', 'LoadBalancer')))
    .toEqual({ 'Fn::GetAtt': [alb, 'LoadBalancerFullName'] });
  expect(exported(eks, dimension('HealthyHostCount', 'TargetGroup'))).toEqual(
    { 'Fn::GetAtt': [idOf(eks, 'AWS::ElasticLoadBalancingV2::TargetGroup'), 'TargetGroupFullName'] });
  for (const name of importsIn(ops)) expect(name).toMatch(/^NfmDash-Eks:/);
  expect(stacks.ops.dependencies).not.toContain(stacks.app);
});

it('rejects any other originTarget', () => {
  for (const originTarget of [undefined, '', 'EKS', 'alb']) {
    expect(() => build({ originTarget }), String(originTarget)).toThrow(/originTarget.*'ecs' or 'eks'/);
  }
});

it('the test distribution exists only with testDistribution=true, has no alias and the same behaviors', () => {
  for (const context of [{}, { testDistribution: 'false' }]) {
    const app = new App({ context: { imageTag: 'test', originTarget: 'ecs', ...context } });
    expect(buildAppStacks(app, env).test).toBeUndefined();
    expect(app.node.tryFindChild('NfmDash-EksTest')).toBeUndefined();
  }
  // Both context shapes: `-c` gives a string, cdk.json a boolean.
  for (const testDistribution of [true, 'true']) {
    const stacks = build({ originTarget: 'ecs', testDistribution });
    expect(stacks.test?.stackName).toBe('NfmDash-EksTest');
    const t = json(stacks.test!);
    const config = distribution(t);
    const production = distribution(json(stacks.app));
    expect(config.Aliases).toBeUndefined();
    expect(config.ViewerCertificate).toBeUndefined(); // the default CloudFront certificate
    expect(config.Comment).toContain('temporary');
    const { Comment: _a, ...test } = withoutOrigins(config);
    const { Comment: _b, Aliases: _c, ViewerCertificate: _d, ...live } = withoutOrigins(production);
    expect(test).toEqual(live);
    expect(config.Origins).toHaveLength(1);
    expect(config.Origins[0].VpcOriginConfig).toMatchObject(
      { OriginReadTimeout: 60, OriginKeepaliveTimeout: 60 });
    expect(config.Origins[0].OriginCustomHeaders).toEqual([{ HeaderName: 'X-Origin-Verify',
      HeaderValue: '{{resolve:secretsmanager:nfm-dashboard/origin-verify:SecretString:::}}' }]);
    // The secret belongs to NfmDash-App: this stack only reads it.
    expect(resources(t, 'AWS::SecretsManager::Secret')).toEqual([]);
    expect(stacks.test!.dependencies).toEqual([stacks.eks]);
  }
});

const COMBINATIONS = ['ecs', 'eks'].flatMap((originTarget) =>
  [false, true].map((testDistribution) => ({ originTarget, testDistribution })));

it('the Eks template does not depend on originTarget or testDistribution', () => {
  const [first, ...others] = COMBINATIONS.map((context) => json(build(context).eks));
  for (const other of others) expect(other).toEqual(first);
});

// An export that appears only with its consumer makes a deploy with --exclusively depend on the
// context Eks was last deployed with.
it('every value imported from Eks is exported by the Eks template at ecs', () => {
  const deployed: string[] = Object.values<Json>(json(build({ originTarget: 'ecs' }).eks).Outputs)
    .flatMap((o) => (o.Export ? [o.Export.Name] : []));
  const stacks = build({ originTarget: 'eks', testDistribution: true });
  for (const consumer of [stacks.app, stacks.ops, stacks.test!]) {
    const names = importsIn(json(consumer));
    expect(names.length, consumer.stackName).toBeGreaterThan(0);
    for (const name of names) expect(deployed, `${consumer.stackName} imports it`).toContain(name);
  }
});
