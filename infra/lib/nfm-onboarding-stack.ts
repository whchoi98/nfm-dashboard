import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import * as path from 'node:path';

export class NfmOnboardingStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: cdk.StackProps) {
    super(scope, id, props);
    const fn = new lambda.Function(this, 'OnboardFn', {
      functionName: 'nfm-dashboard-onboarding',
      runtime: lambda.Runtime.PYTHON_3_13, architecture: lambda.Architecture.ARM_64,
      handler: 'onboard_nfm.handler', timeout: cdk.Duration.minutes(15),
      code: lambda.Code.fromAsset(path.join(__dirname, '../../onboarding')) });
    // 1) Read/service actions that have no meaningful resource to scope to.
    fn.addToRolePolicy(new iam.PolicyStatement({ actions: [
      'networkflowmonitor:ListScopes', 'networkflowmonitor:CreateScope', 'networkflowmonitor:GetScope',
      'networkflowmonitor:ListMonitors', 'networkflowmonitor:CreateMonitor',
      'eks:ListAddons', 'eks:CreateAddon', 'eks:DescribeAddon',
      'eks:ListPodIdentityAssociations', 'eks:CreatePodIdentityAssociation',
      'ec2:DescribeVpcs', 'iam:CreateServiceLinkedRole'], resources: ['*'] }));
    // 2) Role writes scoped to the per-cluster agent roles this Lambda itself creates.
    fn.addToRolePolicy(new iam.PolicyStatement({ actions: [
      'iam:GetRole', 'iam:CreateRole', 'iam:PassRole'],
      resources: [`arn:aws:iam::${this.account}:role/nfm-agent-*`] }));
    // 3) Policy attachment scoped to both the role prefix and the single publish policy.
    fn.addToRolePolicy(new iam.PolicyStatement({ actions: ['iam:AttachRolePolicy'],
      resources: [`arn:aws:iam::${this.account}:role/nfm-agent-*`],
      conditions: { ArnEquals: { 'iam:PolicyARN':
        'arn:aws:iam::aws:policy/CloudWatchNetworkFlowMonitorAgentPublishPolicy' } } }));
    // 수집 설정에 있는 클러스터만 처리. 목록이나 Version 값이 바뀌면 재실행
    const monitors: string = this.node.tryGetContext('nfmMonitors') ?? '';
    const clusters = monitors.split(',').map(m => m.split('=')[1]).filter(Boolean);
    new cdk.CustomResource(this, 'Onboarding', { serviceToken: fn.functionArn,
      properties: { Version: '1', Clusters: clusters } });

    new ssm.CfnAssociation(this, 'AgentInstall', {
      name: 'AWS-ConfigureAWSPackage',
      associationName: 'nfm-dashboard-agent-install',
      targets: [{ key: 'tag:NfmAgent', values: ['managed'] }],
      scheduleExpression: 'rate(1 day)',
      parameters: { action: ['Install'], name: ['AmazonCloudWatchNetworkFlowMonitorAgent'] } });
  }
}
