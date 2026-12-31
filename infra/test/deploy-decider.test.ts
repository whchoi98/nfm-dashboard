import { afterEach, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// Runs scripts/deploy-decider.sh with fake `aws` and `kubectl` first in PATH: no network, no
// kube config, no credentials.
const SCRIPT = path.join(__dirname, '../../scripts/deploy-decider.sh');
const ENDPOINT = 'https://ABC123.gr7.ap-northeast-2.eks.amazonaws.com';
const REPOSITORY = '123456789012.dkr.ecr.ap-northeast-2.amazonaws.com/nfm-decider';

const FAKE_AWS = `#!/usr/bin/env bash
printf 'aws %s\\n' "$*" >> "$FAKE_DIR/calls.log"
case "$1 $2" in
  'eks describe-cluster') echo ${ENDPOINT} ;;
  'cloudformation describe-stacks')
    case "$*" in *RepositoryUri*) echo ${REPOSITORY} ;; *ModelBucketName*) echo "\${FAKE_BUCKET-models-bucket}" ;; esac ;;
  'ecr describe-images') [[ -z "\${FAKE_NO_IMAGE-}" ]] || exit 254 ;;
  's3api head-object') [[ -z "\${FAKE_NO_MODEL-}" ]] || exit 254 ;;
  *) echo "unexpected aws call: $*" >&2; exit 2 ;;
esac
`;
const FAKE_KUBECTL = `#!/usr/bin/env bash
printf 'kubectl %s\\n' "$*" >> "$FAKE_DIR/calls.log"
case " $* " in
  *' config view '*) printf '%s' "$FAKE_SERVER" ;;
  *' get namespace '*) printf '%s' "$FAKE_NAMESPACE" ;;
  *' diff '*) cat > /dev/null; echo 'fake diff'; exit 1 ;;
  *' apply '*) cat >> "$FAKE_DIR/applied" ;;
  *' rollout status '*) exit 0 ;;
  *) echo "unexpected kubectl call: $*" >&2; exit 2 ;;
esac
`;

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

function run(args: string[], env: Record<string, string> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-decider-'));
  dirs.push(dir);
  fs.writeFileSync(path.join(dir, 'aws'), FAKE_AWS, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'kubectl'), FAKE_KUBECTL, { mode: 0o755 });
  const result = spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', timeout: 20_000,
    env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir, KUBECONFIG: '/dev/null', FAKE_DIR: dir,
      FAKE_SERVER: ENDPOINT, FAKE_NAMESPACE: '', ...env } });
  const read = (name: string) => (fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), 'utf8') : '');
  return { status: result.status, output: result.stdout + result.stderr, calls: read('calls.log'), applied: read('applied') };
}

it.each([
  ['the context points at another cluster', { FAKE_SERVER: 'https://other.example' }, 'does not point at'],
  ['the stack has no outputs', { FAKE_BUCKET: 'None' }, 'MODEL_BUCKET'],
  ['the image was not copied', { FAKE_NO_IMAGE: '1' }, 'image tag 0.4.0'],
  ['the model was not copied', { FAKE_NO_MODEL: '1' }, 'model.safetensors'],
])('changes nothing when %s', (_, env, message) => {
  const { status, output, applied } = run([], env as Record<string, string>);
  expect(status).toBe(1);
  expect(output).toContain(message);
  expect(applied).toBe('');
});

it('a dry run names what is new and changes nothing', () => {
  const { status, output, applied } = run(['--dry-run']);
  expect(status).toBe(0);
  expect([...output.matchAll(/^ {2}(\w+\/[\w-]+)$/gm)].map((m) => m[1])).toEqual(['Namespace/nfm-decider', 'NodePool/nfm-decider',
    'ServiceAccount/decider', 'Service/decider', 'NetworkPolicy/decider', 'Deployment/decider']);
  expect(applied).toBe('');
  expect(run(['--dry-run'], { FAKE_NAMESPACE: 'namespace/nfm-decider' }).output).toContain('fake diff');
});

it('applies the filled manifest and waits for the pod', () => {
  const { status, applied, calls } = run([]);
  expect(status).toBe(0);
  expect(applied).toContain(`image: ${REPOSITORY}:0.4.0`);
  expect(applied).toContain('s3://models-bucket/models/');
  expect(applied).not.toContain('${');
  expect(calls).toMatch(/rollout status deployment\/decider/);
});

it('takes no other argument', () => expect(run(['latest']).status).toBe(2));
