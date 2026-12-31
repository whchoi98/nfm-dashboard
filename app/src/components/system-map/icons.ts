import { BrainCircuit, Cpu, Globe, type LucideIcon } from 'lucide-react';
import type { NodeId } from '@/lib/system-map/map';

/** An AWS service: the name of its file in public/aws-icons. Anything else: an icon of the app's own set. */
export const ICONS: Record<NodeId, string | LucideIcon> = {
  browser: Globe, nfmAgent: Cpu, decider: BrainCircuit,
  cloudfront: 'Amazon-CloudFront', alb: 'Elastic-Load-Balancing', app: 'Amazon-Elastic-Kubernetes-Service',
  cognito: 'Amazon-Cognito', bedrock: 'Amazon-Bedrock', gateway: 'Amazon-Bedrock-AgentCore',
  toolNetwork: 'AWS-Lambda', toolNfm: 'AWS-Lambda', toolDdb: 'AWS-Lambda', collector: 'AWS-Lambda', transform: 'AWS-Lambda',
  cloudwatch: 'Amazon-CloudWatch', nfm: 'Amazon-CloudWatch', dnsLogs: 'Amazon-CloudWatch',
  dynamodb: 'Amazon-DynamoDB', athena: 'Amazon-Athena', s3: 'Amazon-Simple-Storage-Service',
  firehose: 'Amazon-Data-Firehose', scheduler: 'Amazon-EventBridge',
  judge: 'AWS-Lambda', sns: 'Amazon-Simple-Notification-Service',
};
