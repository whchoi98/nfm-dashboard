import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as eks from 'aws-cdk-lib/aws-eks';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as sns from 'aws-cdk-lib/aws-sns';

const CLUSTER_NAME = 'icn-eks-01'; // owned outside this app
const LOG_GROUP = `/aws/containerinsights/${CLUSTER_NAME}/application`; // of the cluster's log agent
const NAMESPACE = 'nfm-decider';
const SERVICE_ACCOUNT = 'decider';

/**
 * DeciderStack: what the Strands Decider of the chat needs from AWS: its own copy of the
 * model files and of the image, the read-only role of its pod, and an alarm. The GPU node
 * is not here: Karpenter creates it for the pod of `k8s/decider.yaml`.
 */
export class DeciderStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: cdk.StackProps) {
    super(scope, id, props);

    // Both are filled once by hand (docs/runbooks/decider.md). The bucket stays when the
    // stack is deleted, because only an empty bucket can be deleted.
    const models = new s3.Bucket(this, 'Models', {
      encryption: s3.BucketEncryption.S3_MANAGED, blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true, removalPolicy: cdk.RemovalPolicy.RETAIN });
    const repository = new ecr.Repository(this, 'Repository', {
      repositoryName: 'nfm-decider', imageTagMutability: ecr.TagMutability.IMMUTABLE,
      removalPolicy: cdk.RemovalPolicy.DESTROY, emptyOnDelete: true });

    const podRole = new iam.Role(this, 'PodRole', {
      // Pod Identity tags the session, so the trust needs sts:TagSession too.
      assumedBy: new iam.SessionTagsPrincipal(new iam.ServicePrincipal('pods.eks.amazonaws.com')) });
    podRole.addToPolicy(new iam.PolicyStatement({
      actions: ['s3:ListBucket'], resources: [models.bucketArn],
      conditions: { StringLike: { 's3:prefix': 'models/*' } } }));
    podRole.addToPolicy(new iam.PolicyStatement({
      actions: ['s3:GetObject'], resources: [models.arnForObjects('models/*')] }));
    new eks.CfnPodIdentityAssociation(this, 'PodIdentity', {
      clusterName: CLUSTER_NAME, namespace: NAMESPACE, serviceAccount: SERVICE_ACCOUNT, roleArn: podRole.roleArn });

    // The dashboard logs one line per call (app/src/lib/chat/decider.ts). 1 for a call without
    // an answer and 0 for one with it: the average is the share that fell back.
    const logGroup = logs.LogGroup.fromLogGroupName(this, 'PodLogs', LOG_GROUP);
    const record = (name: string, value: string, states: string[]) => new logs.MetricFilter(this, name, {
      logGroup, metricNamespace: 'NfmDashboard', metricName: 'DeciderFallback', metricValue: value,
      filterPattern: logs.FilterPattern.literal(
        '{ ($.kubernetes.namespace_name = "nfm-dashboard") && ($.log_processed.event = "decider") && ('
        + states.map((s) => `($.log_processed.state = "${s}")`).join(' || ') + ') }') });
    const fallback = record('FallbackFilter', '1', ['timeout', 'error', 'paused']);
    record('AnsweredFilter', '0', ['answered', 'unsure']);

    const alarm = new cloudwatch.Alarm(this, 'FallbackAlarm', {
      alarmName: 'nfm-dashboard-decider-fallback',
      alarmDescription:
        'At least half of the chat questions got no answer from the Strands Decider in two 15-minute ' +
        'periods within 2 hours. The chat still answers them, but slowly and at a higher cost.',
      metric: fallback.metric({ statistic: 'Average', period: cdk.Duration.minutes(15) }),
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      threshold: 0.5,
      // Questions are rare, so two bad periods do not have to follow each other. One alone
      // is the monthly replacement of the node.
      evaluationPeriods: 8, datapointsToAlarm: 2,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING });
    const topic = sns.Topic.fromTopicArn(this, 'AlarmTopic',
      this.formatArn({ service: 'sns', resource: 'nfm-dashboard-alarms' })); // NfmDash-Ops, by its fixed name
    alarm.addAlarmAction(new cwActions.SnsAction(topic));
    alarm.addOkAction(new cwActions.SnsAction(topic));

    new cdk.CfnOutput(this, 'ModelBucketName', { value: models.bucketName });
    new cdk.CfnOutput(this, 'RepositoryUri', { value: repository.repositoryUri });
  }
}
