import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as r53r from 'aws-cdk-lib/aws-route53resolver';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as path from 'node:path';

/**
 * The VPC of every cluster in `nfmMonitors` (cdk.json). The Resolver logs by VPC, and the collector
 * gives a query to a cluster by the node that sent it, so clusters may share a VPC.
 */
export const CLUSTER_VPCS: Record<string, string> = {
  GPU01: 'vpc-0dfa5610180dfa628',
  eksworkshop: 'vpc-0151a6dcd10c1c738',
  'icn-eks-01': 'vpc-02639535ebfce45b3',
  'eks-test-01': 'vpc-02639535ebfce45b3',
  'mesh-test-c1': 'vpc-011e2b2d5846d08ec',
  'mesh-test-c2': 'vpc-0f619df3e29ce4483',
  'mesh-test-c3': 'vpc-0dc1d10b10e3e9c51',
  'ow-on-gpu': 'vpc-0168fb7a4591b6e11',
};

export class DnsStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: cdk.StackProps) {
    super(scope, id, props);
    const lg = new logs.LogGroup(this, 'ResolverDnsLg', {
      logGroupName: '/nfm-dashboard/resolver-dns',
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY });
    const cfg = new r53r.CfnResolverQueryLoggingConfig(this, 'ResolverQlc', {
      name: 'nfm-dashboard-resolver', destinationArn: lg.logGroupArn });
    const logged = new Set<string>();
    for (const [cluster, vpc] of Object.entries(CLUSTER_VPCS)) {
      if (logged.has(vpc)) continue;
      logged.add(vpc);
      // The first one exists since July 2026 and keeps its name.
      new r53r.CfnResolverQueryLoggingConfigAssociation(this, logged.size === 1 ? 'ResolverQlcAssoc' : `ResolverQlcAssoc-${cluster}`, {
        resolverQueryLogConfigId: cfg.attrId, resourceId: vpc });
    }
    new cdk.CfnOutput(this, 'ResolverLogGroup', { value: lg.logGroupName });

    // CoreDNS `log` plugin enablement on all EKS clusters (reversible: Delete restores).
    const fn = new lambda.Function(this, 'CorednsLogFn', {
      functionName: 'nfm-dashboard-coredns-log',
      runtime: lambda.Runtime.PYTHON_3_13, architecture: lambda.Architecture.ARM_64,
      handler: 'enable_coredns_log.handler', timeout: cdk.Duration.minutes(5),
      code: lambda.Code.fromAsset(path.join(__dirname, '../../onboarding')) });
    fn.addEnvironment('SELF_ROLE_ARN', fn.role!.roleArn);
    // Access entries grant the k8s RBAC; this IAM lets the fn create them + read clusters.
    fn.addToRolePolicy(new iam.PolicyStatement({ actions: [
      'eks:DescribeCluster', 'eks:ListClusters',
      'eks:CreateAccessEntry', 'eks:AssociateAccessPolicy', 'eks:ListAccessEntries',
      'eks:DeleteAccessEntry',   // Delete path: best-effort access-entry cleanup
      'sts:GetCallerIdentity'], resources: ['*'] }));
    const cr = new cdk.CustomResource(this, 'CorednsLog', {
      serviceToken: fn.functionArn, properties: { Version: '1' } }); // a new Version runs it again, for all clusters
    cr.node.addDependency(fn.role!);   // IAM policy must exist before the CR invokes the fn
  }
}
