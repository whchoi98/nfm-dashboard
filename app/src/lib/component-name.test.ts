import { describe, expect, it } from 'vitest';
import { componentName, componentTypeText } from './component-name';
import { translator } from './i18n/translate';

const ARN = 'arn:aws:elasticloadbalancing:ap-northeast-2:111122223333:loadbalancer/net/k8s-shop-web-0a1b2c3d4e/0123456789abcdef';

describe('componentName', () => {
  it('names a load balancer by its name, not by its ARN', () => {
    expect(componentName({ componentType: 'AWS::ElasticLoadBalancingV2::LoadBalancer', componentId: ARN, componentArn: ARN })).toBe('k8s-shop-web-0a1b2c3d4e');
  });

  it('names the endpoint of an AWS service by the service and its ID, because every VPC has its own', () => {
    expect(componentName({ componentType: 'AWS::EC2::VPCEndpoint', componentId: 'vpce-1', serviceName: 'com.amazonaws.ap-northeast-2.ecr.api' })).toBe('ecr.api (vpce-1)');
    expect(componentName({ componentId: 'vpce-1', serviceName: 's3' })).toBe('s3 (vpce-1)');
  });

  it('names the endpoint of a private service by its ID: the service name is the ID of another part', () => {
    const serviceName = 'com.amazonaws.vpce.ap-northeast-2.vpce-svc-9';
    expect(componentName({ componentType: 'AWS::EC2::VPCEndpoint', componentId: 'vpce-1', serviceName })).toBe('vpce-1');
    expect(componentName({ componentType: 'AWS::EC2::VPCEndpointService', componentId: 'vpce-svc-9', serviceName })).toBe('vpce-svc-9');
    expect(componentName({ serviceName })).toBe('vpce-svc-9');
  });

  it('takes the ID, the end of the ARN, the type, in this order', () => {
    expect(componentName({ componentType: 'AWS::EC2::NatGateway', componentId: 'nat-1', componentArn: 'arn:aws:ec2:r:1:natgateway/nat-1' })).toBe('nat-1');
    expect(componentName({ componentArn: 'arn:aws:ec2:r:1:natgateway/nat-1' })).toBe('nat-1');
    expect(componentName({ componentType: 'AWS::EC2::NatGateway' })).toBe('AWS::EC2::NatGateway');
    expect(componentName({})).toBe('?');
  });
});

describe('componentTypeText', () => {
  it('says the type in the language of the page and leaves a type it does not know', () => {
    expect(componentTypeText('AWS::EC2::NatGateway', translator('ko'))).toBe('NAT 게이트웨이');
    expect(componentTypeText('AWS::ElasticLoadBalancingV2::LoadBalancer', translator('en'))).toBe('Load balancer');
    expect(componentTypeText('AWS::EC2::Something', translator('en'))).toBe('Something');
    expect(componentTypeText('OTHER', translator('ko'))).toBe('기타');
  });
});
