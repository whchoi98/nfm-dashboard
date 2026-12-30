import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import {
  dashboardBehaviors, dashboardVpcOrigin, EksOrigin, ORIGIN_VERIFY_SECRET_NAME,
} from './dashboard-distribution';

export interface EksTestDistributionStackProps extends cdk.StackProps {
  readonly eksOrigin: EksOrigin;
}

/**
 * EksTestDistributionStack: a temporary distribution to test the VPC origin
 * before production switches to it. No alias, so the Cognito login does not
 * work through it. Delete the stack after the cutover.
 */
export class EksTestDistributionStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: EksTestDistributionStackProps) {
    super(scope, id, props);

    // By name: the secret belongs to NfmDash-App and is only read here.
    const originVerify = cdk.SecretValue.secretsManager(ORIGIN_VERIFY_SECRET_NAME).unsafeUnwrap();
    const distribution = new cloudfront.Distribution(this, 'Dist', {
      comment: 'nfm-dashboard EKS test (temporary, delete after the cutover)',
      ...dashboardBehaviors(dashboardVpcOrigin(props.eksOrigin, originVerify)) });

    new cdk.CfnOutput(this, 'TestUrl', { value: `https://${distribution.distributionDomainName}` });
  }
}
