import * as cdk from 'aws-cdk-lib';
import { AppStack } from './app-stack';
import { EksAppStack } from './eks-app-stack';
import { EksTestDistributionStack } from './eks-test-distribution-stack';
import { OpsAlarmsStack } from './ops-alarms';

const ORIGIN_TARGETS = ['ecs', 'eks'];

/**
 * The stacks that serve and watch the dashboard. The `originTarget` context
 * selects what CloudFront and the alarms point at. `testDistribution=true` adds
 * the temporary NfmDash-EksTest.
 */
export function buildAppStacks(app: cdk.App, env: cdk.Environment) {
  const originTarget: unknown = app.node.tryGetContext('originTarget');
  // No default: a forgotten value must not move production back to the other origin.
  if (typeof originTarget !== 'string' || !ORIGIN_TARGETS.includes(originTarget)) {
    throw new Error(
      `CDK context 'originTarget' must be 'ecs' or 'eks', got ${JSON.stringify(originTarget)}`);
  }
  const eks = new EksAppStack(app, 'NfmDash-Eks', { env });
  const eksOrigin = { alb: eks.alb, vpcOrigin: eks.vpcOrigin };
  const useEks = originTarget === 'eks';
  const appStack = new AppStack(app, 'NfmDash-App', { env, ...(useEks ? { eksOrigin } : {}) });
  const watched = useEks ? eks : appStack;
  const ops = new OpsAlarmsStack(app, 'NfmDash-Ops', {
    env, alb: watched.alb, targetGroup: watched.targetGroup });
  // String() handles both cdk.json booleans and `-c` string values.
  const test = String(app.node.tryGetContext('testDistribution')) === 'true'
    ? new EksTestDistributionStack(app, 'NfmDash-EksTest', { env, eksOrigin })
    : undefined;
  return { eks, app: appStack, ops, test };
}
