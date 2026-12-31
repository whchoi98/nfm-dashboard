import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as ddb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import * as targets from 'aws-cdk-lib/aws-scheduler-targets';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { incidentTableStatement } from './app-permissions';

const APP_URL = 'https://nfm.whchoi.net'; // the links in the messages
const JUDGE = 'nfm-incidents-judge';
/** The inference profiles of `app/src/lib/bedrock.ts`, without `global.`. */
const MODELS = ['anthropic.claude-sonnet-5-6', 'anthropic.claude-sonnet-5-5'];

/** Off unless `-c incidentSending=on` or cdk.json says so. A typing error must not switch it off again. */
function sendingOf(scope: Construct): 'on' | 'off' {
  const value: unknown = scope.node.tryGetContext('incidentSending') ?? 'off';
  if (value !== 'on' && value !== 'off') {
    throw new Error(`CDK context 'incidentSending' must be 'on' or 'off', got ${JSON.stringify(value)}`);
  }
  return value;
}

/**
 * IncidentsStack (ADR-021): a Lambda that judges every new collection, the table of the incidents
 * and the topic of their messages. Deployed and removed on its own: it only reads the tables of
 * NfmDash-Data, by their names. Who gets the messages is not here
 * (docs/runbooks/incidents.md): an address does not belong into a public repository.
 */
export class IncidentsStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: cdk.StackProps) {
    super(scope, id, props);

    // Unlike the flows, owners and notes cannot be collected again. Only a creation that is rolled
    // back takes its empty table along, whose fixed name would block the next deployment.
    const table = new ddb.Table(this, 'Incidents', {
      tableName: 'nfm-incidents', // not `nfm-dashboard-*`, which older roles may read and delete
      partitionKey: { name: 'pk', type: ddb.AttributeType.STRING },
      sortKey: { name: 'sk', type: ddb.AttributeType.STRING },
      billingMode: ddb.BillingMode.PAY_PER_REQUEST, timeToLiveAttribute: 'ttl',
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: cdk.RemovalPolicy.RETAIN_ON_UPDATE_OR_DELETE });
    table.addGlobalSecondaryIndex({ indexName: 'byMonth',
      partitionKey: { name: 'month', type: ddb.AttributeType.STRING },
      sortKey: { name: 'start', type: ddb.AttributeType.STRING } });

    const topic = new sns.Topic(this, 'Messages', { topicName: 'nfm-incidents', enforceSSL: true });

    const dist = path.join(__dirname, '../../judge/dist');
    if (!fs.existsSync(path.join(dist, 'handler.mjs')))
      throw new Error('judge/dist/handler.mjs missing — run: npm -w judge run build');
    const logGroup = new logs.LogGroup(this, 'JudgeLogs', {
      logGroupName: `/aws/lambda/${JUDGE}`, retention: logs.RetentionDays.ONE_MONTH, removalPolicy: cdk.RemovalPolicy.DESTROY });
    const role = new iam.Role(this, 'JudgeRole', { assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com') });
    logGroup.grantWrite(role);
    const arn = (rest: string) => `arn:aws:${rest}`;
    const { region, account } = this;
    role.addToPolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:Query'],
      resources: ['flows', 'meta'].map((name) => arn(`dynamodb:${region}:${account}:table/nfm-dashboard-${name}`)) }));
    role.addToPolicy(incidentTableStatement(this));
    topic.grantPublish(role);
    role.addToPolicy(new iam.PolicyStatement({
      actions: ['bedrock:InvokeModel'],
      // A global profile needs the profile, the model of this Region and the one without a Region.
      resources: MODELS.flatMap((model) => [
        arn(`bedrock:${region}:${account}:inference-profile/global.${model}`), arn(`bedrock:${region}::foundation-model/${model}`),
        arn(`bedrock:::foundation-model/${model}`)]) }));
    role.addToPolicy(new iam.PolicyStatement({
      actions: ['cloudwatch:GetMetricData', 'cloudwatch:ListMetrics'], resources: ['*'] })); // neither takes a resource

    const judge = new lambda.Function(this, 'Judge', {
      functionName: JUDGE, runtime: lambda.Runtime.NODEJS_22_X, architecture: lambda.Architecture.ARM_64,
      handler: 'handler.handler', memorySize: 1024, timeout: cdk.Duration.seconds(120),
      code: lambda.Code.fromAsset(dist, { exclude: ['*', '!handler.mjs'] }), role, logGroup,
      // The metrics are log lines, which the JSON format would wrap.
      loggingFormat: lambda.LoggingFormat.TEXT,
      // The next minute is the retry. A second judge at the same time would only lose the race for the state.
      reservedConcurrentExecutions: 1, retryAttempts: 0, maxEventAge: cdk.Duration.seconds(60),
      environment: {
        TABLE_FLOWS: 'nfm-dashboard-flows', TABLE_META: 'nfm-dashboard-meta', TABLE_INCIDENTS: table.tableName,
        TOPIC_ARN: topic.topicArn, APP_URL, SENDING: sendingOf(this), MONITORS: this.node.tryGetContext('nfmMonitors') ?? '' } });
    new scheduler.Schedule(this, 'EveryMinute', {
      schedule: scheduler.ScheduleExpression.rate(cdk.Duration.minutes(1)),
      description: 'Looks for a new collection of nfm-dashboard and judges it',
      target: new targets.LambdaInvoke(judge, { retryAttempts: 0, maxEventAge: cdk.Duration.seconds(60) }) });

    const operators = sns.Topic.fromTopicArn(this, 'AlarmTopic',
      this.formatArn({ service: 'sns', resource: 'nfm-dashboard-alarms' })); // NfmDash-Ops, by its fixed name
    const alarm = (name: string, metricName: string, threshold: number, evaluationPeriods: number,
      treatMissingData: cloudwatch.TreatMissingData, alarmDescription: string) => {
      const created = new cloudwatch.Alarm(this, `${name}Alarm`, {
        alarmName: `nfm-incidents-${name.toLowerCase()}`, alarmDescription,
        // Written by the last line of every run that worked (judge/src/run.ts).
        metric: new cloudwatch.Metric({
          namespace: 'NfmDashboard', metricName, statistic: 'Maximum', period: cdk.Duration.minutes(5) }),
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD, threshold, evaluationPeriods, treatMissingData });
      created.addAlarmAction(new cwActions.SnsAction(operators));
      created.addOkAction(new cwActions.SnsAction(operators));
    };
    // One failed collection makes 22 minutes: the two after it do not query every category.
    alarm('Collection', 'MinutesSinceCompleteCollection', 25, 2, cloudwatch.TreatMissingData.BREACHING,
      'For more than 25 minutes some category of the flows was not collected, or the judge does not run. '
      + 'New network problems are not found.');
    alarm('Messages', 'MinutesOldestWaitingMessage', 10, 1, cloudwatch.TreatMissingData.NOT_BREACHING,
      'A message about an incident has waited for more than 10 minutes: SNS refuses it.');

    new cdk.CfnOutput(this, 'TopicArn', { value: topic.topicArn });
  }
}
