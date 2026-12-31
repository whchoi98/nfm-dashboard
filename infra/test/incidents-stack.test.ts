import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { IncidentsStack } from '../lib/incidents-stack';

const ACCOUNT = '123456789012';
const synth = (context: Record<string, string> = {}) => Template.fromStack(new IncidentsStack(
  new App({ context: { nfmMonitors: 'm-one=one,m-all=', ...context } }), 'T', { env: { account: ACCOUNT, region: 'ap-northeast-2' } }));
const template = synth();
const source = (file: string) => readFileSync(path.join(__dirname, '../../', file), 'utf8');

type Statement = { Action: string | string[]; Resource: unknown; Condition?: unknown };
const only = (type: string) => {
  const found = Object.entries(template.findResources(type));
  expect(found, type).toHaveLength(1);
  const [id, resource] = found[0];
  return { ...resource, id } as { id: string; [key: string]: any };
};
const statementsOf = (roleId: string): Statement[] => Object.values(template.findResources('AWS::IAM::Policy'))
  .filter((p) => p.Properties.Roles.some((r: { Ref?: string }) => r.Ref === roleId))
  .flatMap((p) => p.Properties.PolicyDocument.Statement);
const judge = () => {
  const [id, resource] = Object.entries(template.findResources('AWS::Lambda::Function'))[0];
  return { id, ...resource.Properties };
};
const judgeStatements = () => statementsOf(judge().Role['Fn::GetAtt'][0]);

describe('NfmDash-Incidents', () => {
  it('has the approved resources and nothing else', () => {
    const types = Object.values(template.toJSON().Resources as Record<string, { Type: string }>).map((r) => r.Type);
    expect(types.sort()).toEqual([
      'AWS::CloudWatch::Alarm', 'AWS::CloudWatch::Alarm', 'AWS::DynamoDB::Table', 'AWS::IAM::Policy', 'AWS::IAM::Policy',
      'AWS::IAM::Role', 'AWS::IAM::Role', 'AWS::Lambda::EventInvokeConfig', 'AWS::Lambda::Function', 'AWS::Logs::LogGroup',
      'AWS::SNS::Topic', 'AWS::SNS::TopicPolicy', 'AWS::Scheduler::Schedule']);
  });

  it('the table survives the stack and can be restored to any point', () => {
    const table = only('AWS::DynamoDB::Table');
    // Except when its creation is rolled back: an empty table that is left over would block the next deployment.
    expect([table.DeletionPolicy, table.UpdateReplacePolicy]).toEqual(['RetainExceptOnCreate', 'Retain']);
    expect(table.Properties).toMatchObject({
      TableName: 'nfm-incidents', BillingMode: 'PAY_PER_REQUEST',
      KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }],
      PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
      TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
      GlobalSecondaryIndexes: [{ IndexName: 'byMonth', Projection: { ProjectionType: 'ALL' },
        KeySchema: [{ AttributeName: 'month', KeyType: 'HASH' }, { AttributeName: 'start', KeyType: 'RANGE' }] }],
    });
  });

  it('no role that exists can reach the table by its name', () => {
    // The ECS task role and the MCP tools have `table/nfm-dashboard-*`.
    expect(only('AWS::DynamoDB::Table').Properties.TableName).not.toMatch(/^nfm-dashboard-/);
  });

  it('the package of the judge holds its bundle and nothing else that lies next to it', () => {
    const app = new App();
    new IncidentsStack(app, 'T', { env: { account: ACCOUNT, region: 'ap-northeast-2' } });
    const { directory } = app.synth();
    const packages = readdirSync(directory).filter((name) => name.startsWith('asset.'));
    expect(packages.map((name) => readdirSync(path.join(directory, name)))).toEqual([['handler.mjs']]);
  });

  it('one judge at a time, and a run that fails or comes too late is not repeated', () => {
    expect(judge()).toMatchObject({
      FunctionName: 'nfm-incidents-judge', Runtime: 'nodejs22.x', Architectures: ['arm64'], Handler: 'handler.handler',
      MemorySize: 1024, Timeout: 120, ReservedConcurrentExecutions: 1,
      // Its metrics are log lines: as JSON they would be wrapped, and CloudWatch would not find them.
      LoggingConfig: { LogFormat: 'Text', LogGroup: { Ref: only('AWS::Logs::LogGroup').id } },
    });
    expect(only('AWS::Lambda::EventInvokeConfig').Properties).toMatchObject({ MaximumRetryAttempts: 0, MaximumEventAgeInSeconds: 60 });
    expect(only('AWS::Scheduler::Schedule').Properties).toMatchObject({
      ScheduleExpression: 'rate(1 minute)', FlexibleTimeWindow: { Mode: 'OFF' }, State: 'ENABLED',
      Target: { RetryPolicy: { MaximumRetryAttempts: 0 }, Arn: { 'Fn::GetAtt': [judge().id, 'Arn'] } } });
    expect(only('AWS::Logs::LogGroup').Properties).toMatchObject({ LogGroupName: '/aws/lambda/nfm-incidents-judge', RetentionInDays: 30 });
  });

  it('knows its tables, its topic, the monitors and the address of the dashboard', () => {
    expect(judge().Environment.Variables).toEqual({
      TABLE_FLOWS: 'nfm-dashboard-flows', TABLE_META: 'nfm-dashboard-meta', TABLE_INCIDENTS: { Ref: only('AWS::DynamoDB::Table').id },
      TOPIC_ARN: { Ref: only('AWS::SNS::Topic').id }, MONITORS: 'm-one=one,m-all=', APP_URL: 'https://nfm.whchoi.net', SENDING: 'off' });
    expect(only('AWS::SNS::Topic').Properties.TopicName).toBe('nfm-incidents');
  });

  it('sends nothing until it is told to, and refuses a value that it does not know', () => {
    const sending = (value?: string) => Object.values(synth(value === undefined ? {} : { incidentSending: value })
      .findResources('AWS::Lambda::Function'))[0].Properties.Environment.Variables.SENDING;
    expect([sending(), sending('off'), sending('on')]).toEqual(['off', 'off', 'on']);
    for (const wrong of ['true', 'ON', '']) expect(() => sending(wrong), wrong).toThrow(/incidentSending/);
  });

  it('the judge reads the flows, writes its own table, sends to one topic and asks two models', () => {
    const arn = (rest: string) => `arn:aws:${rest}`;
    const model = (id: string) => [
      arn(`bedrock:ap-northeast-2:${ACCOUNT}:inference-profile/global.${id}`), arn(`bedrock:ap-northeast-2::foundation-model/${id}`),
      arn(`bedrock:::foundation-model/${id}`)];
    expect(judgeStatements()).toEqual([
      { Effect: 'Allow', Action: ['logs:CreateLogStream', 'logs:PutLogEvents'], Resource: { 'Fn::GetAtt': [only('AWS::Logs::LogGroup').id, 'Arn'] } },
      { Effect: 'Allow', Action: ['dynamodb:GetItem', 'dynamodb:Query'],
        Resource: [arn(`dynamodb:ap-northeast-2:${ACCOUNT}:table/nfm-dashboard-flows`), arn(`dynamodb:ap-northeast-2:${ACCOUNT}:table/nfm-dashboard-meta`)] },
      { Effect: 'Allow', Action: ['dynamodb:GetItem', 'dynamodb:BatchGetItem', 'dynamodb:Query', 'dynamodb:PutItem', 'dynamodb:UpdateItem'],
        Resource: [arn(`dynamodb:ap-northeast-2:${ACCOUNT}:table/nfm-incidents`), arn(`dynamodb:ap-northeast-2:${ACCOUNT}:table/nfm-incidents/index/byMonth`)] },
      { Effect: 'Allow', Action: 'sns:Publish', Resource: { Ref: only('AWS::SNS::Topic').id } },
      { Effect: 'Allow', Action: 'bedrock:InvokeModel', Resource: ['anthropic.claude-sonnet-5-6', 'anthropic.claude-sonnet-5-5'].flatMap(model) },
      { Effect: 'Allow', Action: ['cloudwatch:GetMetricData', 'cloudwatch:ListMetrics'], Resource: '*' },
    ]);
    // Nothing comes from a managed policy.
    for (const role of Object.values(template.findResources('AWS::IAM::Role'))) expect(role.Properties.ManagedPolicyArns).toBeUndefined();
  });

  it('asks for the models that the code calls', () => {
    const [, primary, fallback] = source('app/src/lib/bedrock.ts').match(/MODEL_ID = 'global\.(.+)';\nexport const FALLBACK_MODEL_ID = 'global\.(.+)'/)!;
    const [resources] = judgeStatements().filter((s) => s.Action === 'bedrock:InvokeModel').map((s) => JSON.stringify(s.Resource));
    for (const id of [primary, fallback]) expect(resources).toContain(`global.${id}"`);
  });

  it('nobody may delete anything', () => {
    const actions = Object.values(template.findResources('AWS::IAM::Policy'))
      .flatMap((p) => p.Properties.PolicyDocument.Statement as Statement[]).flatMap((s) => s.Action);
    expect(actions.filter((a) => /delete|\*|batchwrite/i.test(a))).toEqual([]);
  });

  it('both alarms watch the figures that the judge writes and go to the topic of the operators', () => {
    const alarms = Object.values(template.findResources('AWS::CloudWatch::Alarm')).map((a) => a.Properties);
    const byName = (name: string) => alarms.find((a) => a.AlarmName === name)!;
    expect(byName('nfm-incidents-collection')).toMatchObject({
      Namespace: 'NfmDashboard', MetricName: 'MinutesSinceCompleteCollection', Statistic: 'Maximum', Period: 300, EvaluationPeriods: 2,
      Threshold: 25, ComparisonOperator: 'GreaterThanThreshold', TreatMissingData: 'breaching' });
    // The judge keeps silent when it cannot run, so only the first alarm needs to speak then.
    expect(byName('nfm-incidents-messages')).toMatchObject({
      Namespace: 'NfmDashboard', MetricName: 'MinutesOldestWaitingMessage', Statistic: 'Maximum', Period: 300, EvaluationPeriods: 1,
      Threshold: 10, ComparisonOperator: 'GreaterThanThreshold', TreatMissingData: 'notBreaching' });
    const written = source('judge/src/run.ts');
    for (const a of alarms) {
      expect(a.Dimensions).toBeUndefined();
      expect(written).toContain(`${a.MetricName}:`);
      expect(a.AlarmActions).toEqual(a.OKActions);
      expect(JSON.stringify(a.AlarmActions)).toContain('nfm-dashboard-alarms');
    }
  });

  it('the topic takes messages over TLS only', () => {
    template.hasResourceProperties('AWS::SNS::TopicPolicy', { PolicyDocument: { Statement: [
      Match.objectLike({ Effect: 'Deny', Action: 'sns:Publish', Condition: { Bool: { 'aws:SecureTransport': 'false' } } })] } });
  });
});
