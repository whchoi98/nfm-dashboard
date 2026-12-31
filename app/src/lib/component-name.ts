// Names of what a path goes through (traversedConstructs), for the pages and the rankings.
import type { TraversedComponent } from './types';

/** The part of an ARN that people know: a load balancer has its name before the last part, which is a hash. */
function arnName(arn: string): string {
  const loadBalancer = /:loadbalancer\/(?:net|app|gwy)\/([^/]+)/.exec(arn);
  return loadBalancer ? loadBalancer[1] : arn.split(/[:/]/).pop()!;
}

/** Name of a component that tells it apart from every other one. Never empty. */
export function componentName({ componentId, componentArn, componentType, serviceName }: TraversedComponent): string {
  const id = componentId?.startsWith('arn:') ? arnName(componentId) : componentId || (componentArn ? arnName(componentArn) : '');
  if (!serviceName) return id || componentType || '?';
  // com.amazonaws.<region>.<service>; the service of somebody else is com.amazonaws.vpce.<region>.<its ID>.
  const own = /^com\.amazonaws\.vpce\.[^.]+\.(.+)$/.exec(serviceName);
  if (own) return id || own[1];
  const service = serviceName.replace(/^com\.amazonaws\.[a-z]{2}-[^.]+\./, '');
  return id && id !== service ? `${service} (${id})` : service;
}

const TYPE_KEYS: Record<string, string> = {
  'AWS::EC2::NatGateway': 'natGateway',
  'AWS::EC2::InternetGateway': 'internetGateway',
  'AWS::EC2::VPCEndpoint': 'vpcEndpoint',
  'AWS::EC2::VPCEndpointService': 'vpcEndpointService',
  'AWS::EC2::TransitGateway': 'transitGateway',
  'AWS::EC2::TransitGatewayAttachment': 'transitGatewayAttachment',
  'AWS::EC2::VPCPeeringConnection': 'vpcPeering',
  'AWS::EC2::NetworkInterface': 'networkInterface',
  'AWS::EC2::Instance': 'instance',
  'AWS::ElasticLoadBalancingV2::LoadBalancer': 'loadBalancer',
  'AWS::ElasticLoadBalancing::LoadBalancer': 'loadBalancer',
  OTHER: 'other',
};

/** What a component is, in the language of the page. A type without a text keeps its last word. */
export function componentTypeText(type: string | null | undefined, t: (key: string) => string): string {
  if (!type) return t('component.other');
  return type in TYPE_KEYS ? t(`component.${TYPE_KEYS[type]}`) : type.split('::').pop()!;
}
