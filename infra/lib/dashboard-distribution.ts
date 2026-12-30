import * as cdk from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';

/** What a distribution needs to reach the EKS pods (from EksAppStack). */
export interface EksOrigin {
  readonly alb: elbv2.IApplicationLoadBalancer;
  readonly vpcOrigin: cloudfront.IVpcOrigin;
}

/** Secrets Manager secret holding the X-Origin-Verify value; NfmDash-App creates it. */
export const ORIGIN_VERIFY_SECRET_NAME = 'nfm-dashboard/origin-verify';

/** Timeouts and origin-verify header shared by the public ALB origin and the VPC origin. */
export function originOptions(originVerify: string) {
  return {
    readTimeout: cdk.Duration.seconds(60), keepaliveTimeout: cdk.Duration.seconds(60),
    customHeaders: { 'X-Origin-Verify': originVerify } };
}

/** The internal ALB behind the CloudFront VPC origin, with the same header and timeouts as the public one. */
export function dashboardVpcOrigin(eks: EksOrigin, originVerify: string): cloudfront.IOrigin {
  return origins.VpcOrigin.withVpcOrigin(eks.vpcOrigin, {
    domainName: eks.alb.loadBalancerDnsName, ...originOptions(originVerify) });
}

/** Behaviors of the production distribution and of the temporary test distribution. */
export function dashboardBehaviors(origin: cloudfront.IOrigin):
    Pick<cloudfront.DistributionProps, 'defaultBehavior' | 'additionalBehaviors' | 'httpVersion'> {
  const noCache = {
    origin,
    allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
    cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
    originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER,
    viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
  } satisfies cloudfront.BehaviorOptions;
  return {
    defaultBehavior: noCache, // dynamic pages + SSE: no caching, no buffering
    additionalBehaviors: {
      '/api/*': noCache, // explicit: API (incl. SSE /api/ai) is never cached
      '/_next/static/*': {
        origin,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED, // immutable hashed assets
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
    },
    httpVersion: cloudfront.HttpVersion.HTTP2_AND_3 };
}
