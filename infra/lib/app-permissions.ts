import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';

const DYNAMO_WRITE_ACTIONS = [
  'dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:BatchWriteItem'];

/**
 * The table of the incidents (NfmDash-Incidents), for the judge and the pods. Without a delete:
 * rows expire. Not part of `appRuntimeStatements`, so the ECS task role stays as it is.
 */
export function incidentTableStatement(stack: cdk.Stack): iam.PolicyStatement {
  const table = `arn:aws:dynamodb:${stack.region}:${stack.account}:table/nfm-incidents`;
  return new iam.PolicyStatement({
    actions: ['dynamodb:GetItem', 'dynamodb:BatchGetItem', 'dynamodb:Query', 'dynamodb:PutItem', 'dynamodb:UpdateItem'],
    resources: [table, `${table}/index/byMonth`] });
}

/** Runtime permissions of the dashboard app, shared by the ECS task role and the EKS pod role. */
export function appRuntimeStatements(
  stack: cdk.Stack, { dynamoWrite }: { dynamoWrite: boolean },
): iam.PolicyStatement[] {
  const region = 'ap-northeast-2';
  const { account } = stack;
  return [
    new iam.PolicyStatement({ // Converse(Stream) on global inference profile
      actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
      resources: ['*'] }), // global profile fans out to multi-region foundation-model ARNs
    new iam.PolicyStatement({ // SigV4 MCP calls to the AgentCore gateway
      actions: ['bedrock-agentcore:InvokeGateway'],
      resources: [`arn:aws:bedrock-agentcore:${region}:${account}:gateway/*`] }),
    new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:Scan', 'dynamodb:BatchGetItem',
        ...(dynamoWrite ? DYNAMO_WRITE_ACTIONS : [])],
      resources: [`arn:aws:dynamodb:${region}:${account}:table/nfm-dashboard-*`,
        `arn:aws:dynamodb:${region}:${account}:table/nfm-dashboard-*/index/*`] }),
    new iam.PolicyStatement({
      actions: ['lambda:InvokeFunction'],
      resources: [`arn:aws:lambda:${region}:${account}:function:nfm-dashboard-collector`] }),
    new iam.PolicyStatement({
      actions: ['cloudwatch:GetMetricData', 'cloudwatch:ListMetrics', 'cloudwatch:DescribeAlarms'],
      resources: ['*'] }),
    new iam.PolicyStatement({
      actions: ['ssm:GetParameter'],
      resources: [`arn:aws:ssm:${region}:${account}:parameter/nfm-dashboard/*`] }),
    new iam.PolicyStatement({ // SecureString /nfm-dashboard/gateway-url (aws/ssm key)
      actions: ['kms:Decrypt'], resources: ['*'],
      conditions: { StringEquals: { 'kms:ViaService': `ssm.${region}.amazonaws.com` } } }),
    new iam.PolicyStatement({ // /api/history: run Athena queries against the flow archive
      actions: ['athena:StartQueryExecution', 'athena:GetQueryExecution', 'athena:GetQueryResults',
        'athena:StopQueryExecution'],
      resources: [`arn:aws:athena:${region}:${account}:workgroup/nfm-dashboard`] }),
    new iam.PolicyStatement({ // Glue: resolve the flows_archive table schema/partitions
      actions: ['glue:GetTable', 'glue:GetDatabase', 'glue:GetPartitions', 'glue:GetTableVersions'],
      resources: [
        `arn:aws:glue:${region}:${account}:catalog`,
        `arn:aws:glue:${region}:${account}:database/nfm_dashboard`,
        `arn:aws:glue:${region}:${account}:table/nfm_dashboard/flows_archive`] }),
    new iam.PolicyStatement({ // S3: read Parquet objects from the flow archive bucket
      actions: ['s3:GetObject', 's3:ListBucket', 's3:GetBucketLocation'],
      resources: [
        `arn:aws:s3:::nfm-dashboard-flow-archive-${account}`,
        `arn:aws:s3:::nfm-dashboard-flow-archive-${account}/*`] }),
    new iam.PolicyStatement({ // S3: Athena writes/reads query results in this bucket
      // GetBucketLocation is required for Athena to verify the query-output bucket.
      actions: ['s3:GetObject', 's3:PutObject', 's3:ListBucket', 's3:GetBucketLocation'],
      resources: [
        `arn:aws:s3:::nfm-dashboard-athena-results-${account}`,
        `arn:aws:s3:::nfm-dashboard-athena-results-${account}/*`] }),
  ];
}
