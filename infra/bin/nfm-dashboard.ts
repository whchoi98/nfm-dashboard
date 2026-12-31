import * as cdk from 'aws-cdk-lib';
import { DataStack } from '../lib/data-stack';
import { NfmOnboardingStack } from '../lib/nfm-onboarding-stack';
import { AgentCoreStack } from '../lib/agentcore-stack';
import { buildAppStacks } from '../lib/app-stacks';
import { DnsStack } from '../lib/dns-stack';
import { DeciderStack } from '../lib/decider-stack';
import { IncidentsStack } from '../lib/incidents-stack';

const app = new cdk.App();
const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION ?? 'ap-northeast-2',
};
new DataStack(app, 'NfmDash-Data', { env });
new NfmOnboardingStack(app, 'NfmDash-Onboarding', { env });
new AgentCoreStack(app, 'NfmDash-AgentCore', { env });
buildAppStacks(app, env); // App, Ops, Eks and the optional EksTest
new DnsStack(app, 'NfmDash-Dns', { env });
new DeciderStack(app, 'NfmDash-Decider', { env });
new IncidentsStack(app, 'NfmDash-Incidents', { env });
