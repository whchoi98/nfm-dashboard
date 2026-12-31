import { it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { AppStack } from '../lib/app-stack';

// Text checks only: no YAML parser is a dependency of this workspace.
const manifest = () => fs.readFileSync(path.join(__dirname, '../../k8s/nfm-dashboard.yaml'), 'utf8');
const documents = () => manifest().split(/^---$/m);
const kindOf = (doc: string) => doc.match(/^kind: (\w+)$/m)?.[1];
const document = (kind: string) => {
  const found = documents().filter((d) => kindOf(d) === kind);
  expect(found).toHaveLength(1);
  return found[0];
};
/** The number at `key` inside the block that starts at the line `block:`. */
const numberIn = (block: string, key: string) => {
  const found = manifest().match(new RegExp(`^( +)${block}:\\n(?:\\1 .*\\n)*?\\1 +${key}: (\\d+)(?: +#.*)?$`, 'm'));
  expect(found, `${block}.${key}`).not.toBeNull();
  return Number(found![2]);
};

const PLACEHOLDERS = ['APP_IMAGE', 'APP_URL', 'COGNITO_CLIENT_ID', 'COGNITO_DOMAIN',
  'COGNITO_USER_POOL_ID', 'MONITORS', 'TARGET_GROUP_ARN'];
// Environment values that envsubst fills; all others are written out.
const PLACEHOLDER_ENV = ['APP_URL', 'COGNITO_USER_POOL_ID', 'COGNITO_CLIENT_ID', 'COGNITO_DOMAIN', 'MONITORS'];

it('the pod gets the ECS environment plus KEEP_ALIVE_TIMEOUT, ORIGIN_VERIFY_SECRET and DECIDER_URL', () => {
  const template = Template.fromStack(new AppStack(
    new App({ context: { imageTag: 'test', nfmMonitors: 'm=c' } }), 'T',
    { env: { account: '123456789012', region: 'ap-northeast-2' } }));
  const container = Object.values(template.findResources('AWS::ECS::TaskDefinition'))[0]
    .Properties.ContainerDefinitions[0];
  const environment: Array<{ Name: string; Value: unknown }> = container.Environment;
  const secrets: Array<{ Name: string }> = container.Secrets;

  const names = [...manifest().matchAll(/^\s+- name: ([A-Z][A-Z0-9_]+)$/gm)].map((m) => m[1]);
  expect(names.sort()).toEqual([...new Set([
    ...environment.map((e) => e.Name), ...secrets.map((s) => s.Name),
    'KEEP_ALIVE_TIMEOUT', 'ORIGIN_VERIFY_SECRET', 'DECIDER_URL'])].sort());

  // Values written out in the manifest must not drift from the task definition.
  const values = new Map([...manifest().matchAll(/- name: ([A-Z0-9_]+)\n +value: "([^"]*)"/g)]
    .map((m) => [m[1], m[2]]));
  for (const name of PLACEHOLDER_ENV) expect([name, values.get(name)]).toEqual([name, `\${${name}}`]);
  for (const { Name, Value } of environment) {
    // Tokens (objects) are only known at deploy time.
    if (typeof Value === 'string' && !PLACEHOLDER_ENV.includes(Name)) {
      expect([Name, values.get(Name)]).toEqual([Name, Value]);
    }
  }
  expect(values.get('KEEP_ALIVE_TIMEOUT')).toBe('125000');
  // The service of k8s/decider.yaml, reachable only inside the cluster.
  const decider = fs.readFileSync(path.join(__dirname, '../../k8s/decider.yaml'), 'utf8')
    .split(/^---$/m).find((d) => kindOf(d) === 'Service')!;
  const [name, namespace, port] = [/^  name: (\S+)$/m, /^  namespace: (\S+)$/m, /^      port: (\d+)$/m]
    .map((field) => decider.match(field)![1]);
  expect(values.get('DECIDER_URL')).toBe(`http://${name}.${namespace}.svc.cluster.local:${port}`);
  // A pod without the origin check must not start.
  expect(manifest()).toMatch(new RegExp('- name: ORIGIN_VERIFY_SECRET\\n +valueFrom:\\n'
    + ' +secretKeyRef:\\n +name: nfm-dashboard-origin-verify\\n +key: ORIGIN_VERIFY_SECRET\\n'));
  expect(manifest()).not.toContain('optional:');
});

it('readiness tolerates as much as the ALB: periodSeconds 15, failureThreshold 5', () => {
  expect(numberIn('readinessProbe', 'periodSeconds')).toBe(15);
  expect(numberIn('readinessProbe', 'failureThreshold')).toBe(5);
});

it('no secret value and no 12-digit account id appears in the file', () => {
  expect(manifest()).not.toMatch(/\d{12}/);
  expect(documents().map(kindOf)).not.toContain('Secret');
  expect(manifest()).not.toMatch(/- name: ORIGIN_VERIFY_SECRET\n +value:/);
});

it('envsubst has exactly the seven placeholders to fill', () => {
  const braced = [...manifest().matchAll(/\$\{([A-Z_]+)\}/g)].map((m) => m[1]);
  expect([...new Set(braced)].sort()).toEqual(PLACEHOLDERS);
  // Any other `$` must not read as a variable.
  expect(manifest().replace(/\$\{[A-Z_]+\}/g, '')).not.toMatch(/\$[A-Za-z_{]/);
});

it('the TargetGroupBinding leaves security group rules to CDK', () => {
  expect(document('TargetGroupBinding')).not.toMatch(/^ *networking:/m);
});

it('the binding comes before the Deployment, so new pods get the readiness gate', () => {
  expect(documents().map(kindOf)).toEqual(['Namespace', 'ServiceAccount', 'Service',
    'TargetGroupBinding', 'PodDisruptionBudget', 'Deployment']);
});

it('preStop plus the longest chat response fits in the termination grace period', () => {
  const preStop = numberIn('preStop', 'seconds');
  const grace = Number(manifest().match(/^ +terminationGracePeriodSeconds: (\d+)$/m)?.[1]);
  expect(preStop).toBe(20);
  expect(grace).toBe(330);
  expect(preStop + 300).toBeLessThanOrEqual(grace);
});

it('pins the deployment, placement, resource, probe and security values', () => {
  const plain = (kind: string) => document(kind).replace(/ +#.*$/gm, '');
  const has = (kind: string, ...blocks: string[][]) => {
    for (const lines of blocks) expect(plain(kind)).toContain(`\n${lines.join('\n')}\n`);
  };

  has('Namespace', [
    '    elbv2.k8s.aws/pod-readiness-gate-inject: enabled',
    '    pod-security.kubernetes.io/enforce: restricted']);
  has('ServiceAccount', ['metadata:', '  name: nfm-dashboard']);
  has('TargetGroupBinding', [
    '  targetType: ip', '  serviceRef:', '    name: nfm-dashboard', '    port: 80']);
  has('PodDisruptionBudget', ['  minAvailable: 1'], ['  unhealthyPodEvictionPolicy: AlwaysAllow']);
  has('Deployment',
    ['  replicas: 2'],
    ['      maxUnavailable: 0', '      maxSurge: 1'],
    ['      annotations:',
      '        instrumentation.opentelemetry.io/inject-nodejs: "false"',
      '        instrumentation.opentelemetry.io/inject-java: "false"',
      '        instrumentation.opentelemetry.io/inject-python: "false"',
      '        instrumentation.opentelemetry.io/inject-dotnet: "false"',
      '        sidecar.istio.io/inject: "false"'],
    ['      serviceAccountName: nfm-dashboard', '      automountServiceAccountToken: false'],
    ['      nodeSelector:', '        karpenter.sh/nodepool: general', '        kubernetes.io/arch: arm64'],
    ['        - maxSkew: 1', '          minDomains: 2',
      '          topologyKey: topology.kubernetes.io/zone', '          whenUnsatisfiable: DoNotSchedule',
      '          labelSelector:', '            matchLabels:',
      '              app.kubernetes.io/name: nfm-dashboard'],
    ['          matchLabelKeys:', '            - pod-template-hash'],
    ['      securityContext:', '        runAsNonRoot: true', '        runAsUser: 1000',
      '        runAsGroup: 1000', '        seccompProfile:', '          type: RuntimeDefault'],
    ['          resources:', '            requests:', '              cpu: 500m',
      '              memory: 1Gi', '            limits:', '              memory: 4Gi',
      '          startupProbe:', '            httpGet:', '              path: /api/health',
      '              port: http', '            periodSeconds: 2', '            failureThreshold: 60'],
    ['          readinessProbe:', '            httpGet:', '              path: /api/health',
      '              port: http', '            periodSeconds: 15', '            timeoutSeconds: 5',
      '            failureThreshold: 5'],
    ['          livenessProbe:', '            tcpSocket:', '              port: http',
      '            periodSeconds: 30', '            failureThreshold: 10'],
    ['          securityContext:', '            allowPrivilegeEscalation: false',
      '            readOnlyRootFilesystem: true', '            capabilities:',
      '              drop: ["ALL"]'],
    ['            - name: tmp', '              mountPath: /tmp',
      '            - name: next-cache', '              mountPath: /srv/app/.next/cache'],
    ['        - name: tmp', '          emptyDir:', '            sizeLimit: 64Mi',
      '        - name: next-cache', '          emptyDir:', '            sizeLimit: 256Mi']);
});

it('Karpenter moves the pods late and rarely, but can always empty a node', () => {
  const template = document('Deployment').match(/\n  template:\n([\s\S]*?)\n    spec:/)![1];
  // A duration, never "true": the node pool has expireAfter but no terminationGracePeriod,
  // so a permanent protection would keep an expired node forever.
  expect(template).toMatch(/karpenter\.sh\/do-not-disrupt: "1h"/);
  expect(Number(template.match(/karpenter\.sh\/disruption-cost: "(\d+)"/)?.[1])).toBeGreaterThan(0);
});
