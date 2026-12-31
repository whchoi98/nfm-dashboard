import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as eks from 'aws-cdk-lib/aws-eks';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as iam from 'aws-cdk-lib/aws-iam';
import { appRuntimeStatements, incidentTableStatement } from './app-permissions';

// Existing icn-vpc-01 and its cluster, owned outside this app.
const VPC_ID = 'vpc-02639535ebfce45b3';
const PRIVATE_SUBNETS = [
  { az: 'ap-northeast-2a', id: 'subnet-0cf192f7718374fc6' },
  { az: 'ap-northeast-2b', id: 'subnet-0559928fa7c135be4' },
  { az: 'ap-northeast-2c', id: 'subnet-0657e5cee50ef1644' },
  { az: 'ap-northeast-2d', id: 'subnet-096951b8d12a462ee' },
];
const NODE_SG_ID = 'sg-0838bf952d03658e0'; // shared by every node of the cluster
const VPC_ORIGIN_SG_ID = 'sg-0b15882a7cdbe4ca3'; // CloudFront-VPCOrigins-Service-SG
const CLUSTER_NAME = 'icn-eks-01';
const NAMESPACE = 'nfm-dashboard';
const SERVICE_ACCOUNT = 'nfm-dashboard';

/**
 * EksAppStack: what the dashboard pods on EKS need from AWS: an internal ALB
 * reached through a CloudFront VPC origin, and the pod's IAM role. The pods
 * register in the target group themselves (TargetGroupBinding).
 */
export class EksAppStack extends cdk.Stack {
  readonly alb: elbv2.ApplicationLoadBalancer;
  readonly targetGroup: elbv2.ApplicationTargetGroup;
  readonly vpcOrigin: cloudfront.VpcOrigin;

  constructor(scope: Construct, id: string, props: cdk.StackProps) {
    super(scope, id, props);

    // Imported by id, so synth needs no lookup. Route table ids are only read by
    // routing constructs, which this stack has none of.
    cdk.Annotations.of(this).acknowledgeWarning('@aws-cdk/aws-ec2:noSubnetRouteTableId');
    const vpc = ec2.Vpc.fromVpcAttributes(this, 'Vpc', {
      vpcId: VPC_ID,
      availabilityZones: PRIVATE_SUBNETS.map((s) => s.az),
      privateSubnetIds: PRIVATE_SUBNETS.map((s) => s.id) });

    const albSg = new ec2.SecurityGroup(this, 'AlbSg', {
      vpc, description: 'nfm-dashboard internal ALB - ingress from CloudFront VPC origins only',
      allowAllOutbound: true });
    albSg.addIngressRule(
      ec2.SecurityGroup.fromSecurityGroupId(this, 'VpcOriginSg', VPC_ORIGIN_SG_ID),
      ec2.Port.tcp(80), 'CloudFront VPC origin');
    const nodeSg = ec2.SecurityGroup.fromSecurityGroupId(this, 'NodeSg', NODE_SG_ID);
    nodeSg.addIngressRule(albSg, ec2.Port.tcp(3000), 'nfm-dashboard: internal ALB to app pods');

    this.alb = new elbv2.ApplicationLoadBalancer(this, 'Alb', {
      vpc, internetFacing: false, securityGroup: albSg,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      deletionProtection: true,
      idleTimeout: cdk.Duration.seconds(120) }); // SSE streams idle longer than default 60s
    // A stack deletion fails on the protected ALB. Without this dependency the
    // ingress rules are deleted before that and the ALB stops serving.
    this.alb.node.addDependency(albSg, nodeSg);

    this.targetGroup = new elbv2.ApplicationTargetGroup(this, 'TargetGroup', {
      vpc, targetType: elbv2.TargetType.IP,
      port: 3000, protocol: elbv2.ApplicationProtocol.HTTP,
      deregistrationDelay: cdk.Duration.seconds(300), // a chat response streams for up to 300 s
      // 15s x 5 tolerates a blocking cold compute (2026-07-15 incident, see app-stack.ts).
      healthCheck: { path: '/api/health', healthyHttpCodes: '200',
        interval: cdk.Duration.seconds(15), healthyThresholdCount: 2,
        unhealthyThresholdCount: 5 } });
    const listener = this.alb.addListener('Http', {
      port: 80, open: false, // open: true would add a 0.0.0.0/0 ingress rule
      defaultTargetGroups: [this.targetGroup] });

    this.vpcOrigin = new cloudfront.VpcOrigin(this, 'VpcOrigin', {
      endpoint: cloudfront.VpcOriginEndpoint.applicationLoadBalancer(this.alb),
      httpPort: 80, protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY });

    const podRole = new iam.Role(this, 'PodRole', {
      // Pod Identity tags the session, so the trust needs sts:TagSession too.
      assumedBy: new iam.SessionTagsPrincipal(new iam.ServicePrincipal('pods.eks.amazonaws.com')) });
    for (const statement of appRuntimeStatements(this, { dynamoWrite: false })) {
      podRole.addToPolicy(statement);
    }
    podRole.addToPolicy(incidentTableStatement(this));
    new eks.CfnPodIdentityAssociation(this, 'PodIdentity', {
      clusterName: CLUSTER_NAME, namespace: NAMESPACE, serviceAccount: SERVICE_ACCOUNT,
      roleArn: podRole.roleArn });

    // Imported by NfmDash-App, Ops and EksTest. Exported whether or not one of them does, so
    // no deploy depends on the context this stack was last deployed with.
    this.exportValue(this.alb.loadBalancerDnsName);
    this.exportValue(this.vpcOrigin.vpcOriginId);
    this.exportValue(this.alb.loadBalancerFullName);
    this.exportValue(this.targetGroup.targetGroupFullName);
    this.exportValue(listener.listenerArn);

    new cdk.CfnOutput(this, 'TargetGroupArn', { value: this.targetGroup.targetGroupArn });
  }
}
