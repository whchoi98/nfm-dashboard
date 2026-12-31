import { expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

// Text checks only: no YAML parser is a dependency of this workspace.
const read = (file: string) => fs.readFileSync(path.join(__dirname, '../../k8s', file), 'utf8');
const manifest = read('decider.yaml');
const document = (kind: string) => manifest.split(/^---$/m).filter((d) => new RegExp(`^kind: ${kind}$`, 'm').test(d));

it('starts with the Namespace, which the deploy script applies first', () => {
  expect(manifest.split(/^---$/m)[0]).toMatch(/^kind: Namespace$/m);
});

it('the node pool can never hold more than one g6e.xlarge', () => {
  const [pool] = document('NodePool');
  expect(pool).toMatch(/values: \["g6e\.xlarge"\]/);
  expect(pool).toMatch(/values: \["on-demand"\]/);
  expect(pool).toMatch(/limits:\n +nvidia\.com\/gpu: 1$/m);
});

it('only the Decider runs on its node, and it runs nowhere else', () => {
  const taint = /- key: nvidia\.com\/gpu\n +value: nfm-decider\n +effect: NoSchedule/;
  expect(document('NodePool')[0]).toMatch(taint);
  const [deployment] = document('Deployment');
  expect(deployment).toMatch(/nodeSelector:\n +karpenter\.sh\/nodepool: nfm-decider/);
  expect(deployment).toMatch(/- key: nvidia\.com\/gpu\n +operator: Equal\n +value: nfm-decider/);
  // The device plugin of the cluster selects its nodes by this label.
  expect(document('NodePool')[0]).toMatch(/node-pool: gpu/);
});

it('only the dashboard pods can reach the server, which has no login of its own', () => {
  expect(document('Service')[0]).toMatch(/type: ClusterIP/);
  const [policy] = document('NetworkPolicy');
  expect(policy).toMatch(/policyTypes: \["Ingress"\]/);
  expect(policy.match(/- from:/g)).toHaveLength(1);
  // One entry with both selectors: two entries would let in the whole namespace, or that label from everywhere.
  expect(policy).toMatch(/- namespaceSelector:\n +matchLabels:\n +kubernetes\.io\/metadata\.name: nfm-dashboard\n +podSelector:\n +matchLabels:\n +app\.kubernetes\.io\/name: nfm-dashboard/);
});

it('envsubst has two placeholders to fill, and no account id is in the file', () => {
  const found = [...manifest.matchAll(/\$\{([A-Z_]+)\}/g)].map((m) => m[1]);
  expect([...new Set(found)].sort()).toEqual(['DECIDER_IMAGE', 'MODEL_BUCKET']);
  expect(manifest).not.toMatch(/\d{12}/);
});
