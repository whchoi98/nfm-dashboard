import { expect, it } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { DeciderStack } from '../lib/decider-stack';

const template = Template.fromStack(new DeciderStack(new App(), 'T', {
  env: { account: '123456789012', region: 'ap-northeast-2' } }));

it('has the approved resources and nothing else', () => {
  const types = Object.values(template.toJSON().Resources as Record<string, { Type: string }>).map((r) => r.Type);
  expect(types.sort()).toEqual([
    'AWS::CloudWatch::Alarm', 'AWS::ECR::Repository', 'AWS::EKS::PodIdentityAssociation', 'AWS::IAM::Policy',
    'AWS::IAM::Role', 'AWS::Logs::MetricFilter', 'AWS::Logs::MetricFilter', 'AWS::S3::Bucket', 'AWS::S3::BucketPolicy']);
});

it('the bucket is private, encrypted and only reachable over TLS', () => {
  template.hasResourceProperties('AWS::S3::Bucket', {
    PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
    BucketEncryption: Match.anyValue() });
  template.hasResourceProperties('AWS::S3::BucketPolicy', { PolicyDocument: { Statement: Match.arrayWith([
    Match.objectLike({ Effect: 'Deny', Condition: { Bool: { 'aws:SecureTransport': 'false' } } })]) } });
});

it('an image tag is never overwritten', () => {
  template.hasResourceProperties('AWS::ECR::Repository', { RepositoryName: 'nfm-decider', ImageTagMutability: 'IMMUTABLE' });
});

it('the pod reads the model files and can do nothing else', () => {
  const [policy] = Object.values(template.findResources('AWS::IAM::Policy'));
  const statements: { Action: string | string[]; Resource: unknown; Condition?: unknown }[] = policy.Properties.PolicyDocument.Statement;
  expect(statements.map((s) => s.Action)).toEqual(['s3:ListBucket', 's3:GetObject']);
  expect(JSON.stringify(statements[1].Resource)).toContain('/models/*');
  expect(statements[0].Condition).toEqual({ StringLike: { 's3:prefix': 'models/*' } });
  template.hasResourceProperties('AWS::EKS::PodIdentityAssociation', {
    ClusterName: 'icn-eks-01', Namespace: 'nfm-decider', ServiceAccount: 'decider' });
});

it('the alarm looks at the share of questions that the Decider did not answer', () => {
  const filters = Object.values(template.findResources('AWS::Logs::MetricFilter')).map((f) => f.Properties);
  for (const f of filters) {
    expect(f.LogGroupName).toBe('/aws/containerinsights/icn-eks-01/application');
    expect(f.FilterPattern).toContain('$.kubernetes.namespace_name = "nfm-dashboard"');
    expect(f.FilterPattern).toContain('$.log_processed.event = "decider"');
    expect(f.MetricTransformations[0]).toMatchObject({ MetricNamespace: 'NfmDashboard', MetricName: 'DeciderFallback' });
  }
  const pattern = (value: string) => filters.find((f) => f.MetricTransformations[0].MetricValue === value)!.FilterPattern;
  for (const state of ['timeout', 'error', 'paused']) expect(pattern('1')).toContain(`$.log_processed.state = "${state}"`);
  for (const state of ['answered', 'unsure']) expect(pattern('0')).toContain(`$.log_processed.state = "${state}"`);
  template.hasResourceProperties('AWS::CloudWatch::Alarm', {
    Statistic: 'Average', Threshold: 0.5, Period: 900, EvaluationPeriods: 8, DatapointsToAlarm: 2,
    TreatMissingData: 'notBreaching', AlarmActions: [Match.anyValue()], OKActions: [Match.anyValue()] });
});
