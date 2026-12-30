import { describe, it, expect, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// Runs scripts/deploy-eks.sh with fake `aws` and `kubectl` first in PATH: no
// network, no kube config, no credentials.
const ROOT = path.join(__dirname, '../..');
const SCRIPT = path.join(ROOT, 'scripts/deploy-eks.sh');
const ENDPOINT = 'https://ABC123.gr7.ap-northeast-2.eks.amazonaws.com';
const ACCOUNT = '123456789012';
const SECRET = 'p"a$s\\w \'o`r$(d)%é';

// Each call is logged as `<tool> <args>`; kubectl input goes to stdin.<n>.
const FAKE_AWS = `#!/usr/bin/env bash
printf 'aws %s\\n' "$*" >> "$FAKE_DIR/calls.log"
output() {
  case "$1" in
    AppUrl) echo "\${FAKE_APP_URL-https://nfm.example.test}" ;;
    UserPoolId) echo ap-northeast-2_Pool ;;
    ClientId) echo "\${FAKE_CLIENT_ID-client123}" ;;
    CognitoDomain) echo "\${FAKE_COGNITO_DOMAIN-https://nfm.auth.ap-northeast-2.amazoncognito.com}" ;;
    TargetGroupArn) echo arn:aws:elasticloadbalancing:ap-northeast-2:${ACCOUNT}:targetgroup/t/1 ;;
  esac
}
case "$1 $2" in
  'eks describe-cluster') echo "$FAKE_ENDPOINT" ;;
  'ecr describe-repositories') echo ${ACCOUNT}.dkr.ecr.ap-northeast-2.amazonaws.com/nfm-dashboard-app ;;
  'ecr describe-images') [[ "$*" == *imageTag=good* ]] || { echo ImageNotFoundException >&2; exit 254; } ;;
  'cloudformation describe-stacks')
    output "$(sed -n "s/.*OutputKey=='\\([A-Za-z]*\\)'.*/\\1/p" <<< "$*")" ;;
  'secretsmanager describe-secret') [[ -z "\${FAKE_DESCRIBE_FAILS-}" ]] || exit 254; echo '{"Name":"described-secret-metadata"}' ;;
  'secretsmanager get-secret-value') [[ -z "\${FAKE_SECRET_FAILS-}" ]] || exit 255; cat "$FAKE_DIR/secret.json" ;;
  'elbv2 describe-target-health')
    n=$(cat "$FAKE_DIR/polls" 2>/dev/null || echo 0); echo $((n + 1)) > "$FAKE_DIR/polls"
    read -r -a sets <<< "$FAKE_STATES"
    (( n < \${#sets[@]} )) || n=$(( \${#sets[@]} - 1 ))
    jq -cn --arg s "\${sets[n]}" '{TargetHealthDescriptions: ($s | split(",") | map({TargetHealth: {State: .}}))}' ;;
  *) echo "unexpected aws call: $*" >&2; exit 2 ;;
esac
`;

const FAKE_KUBECTL = `#!/usr/bin/env bash
printf 'kubectl %s\\n' "$*" >> "$FAKE_DIR/calls.log"
if [[ " $* " == *' -f - '* ]]; then
  n=$(ls "$FAKE_DIR" | grep -c '^stdin\\.' || true)
  cat > "$FAKE_DIR/stdin.$n"
  [[ -s "$FAKE_DIR/stdin.$n" ]] || { echo 'error: no objects passed' >&2; exit 1; }
fi
case " $* " in
  *' config view '*) [[ -n "$FAKE_SERVER" ]] || { echo 'error: context not found' >&2; exit 1; }; printf '%s' "$FAKE_SERVER" ;;
  *' get namespace '*) printf '%s' "$FAKE_NAMESPACE" ;;
  *' diff '*) echo 'fake diff'; exit "$FAKE_DIFF_EXIT" ;;
  *' apply '*)
    case "\${FAKE_APPLY_FAILS-}" in
      secret) [[ " $* " != *' --server-side '* ]] || { echo 'error: forbidden' >&2; exit 1; } ;;
      manifest) ! grep -q '^kind: Deployment' "$FAKE_DIR/stdin.$n" || { echo 'error: forbidden' >&2; exit 1; } ;;
    esac
    echo applied ;;
  *' rollout status '*) exit "$FAKE_ROLLOUT_EXIT" ;;
  *) echo "unexpected kubectl call: $*" >&2; exit 2 ;;
esac
`;

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

function run(args: string[], env: Record<string, string> = {}, secret: string = SECRET) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-eks-'));
  dirs.push(dir);
  fs.writeFileSync(path.join(dir, 'aws'), FAKE_AWS, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'kubectl'), FAKE_KUBECTL, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'secret.json'), JSON.stringify({ Name: 'x', SecretString: secret }));
  const result = spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8', timeout: 20_000,
    env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir, KUBECONFIG: '/dev/null', FAKE_DIR: dir,
      FAKE_ENDPOINT: ENDPOINT, FAKE_SERVER: ENDPOINT, FAKE_NAMESPACE: 'namespace/nfm-dashboard',
      FAKE_DIFF_EXIT: '1', FAKE_ROLLOUT_EXIT: '0', FAKE_STATES: 'healthy,healthy,draining',
      TARGET_WAIT_SECONDS: '0', ...env },
  });
  const read = (name: string) => fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), 'utf8') : '';
  const calls = read('calls.log').split('\n').filter(Boolean);
  const stdins = fs.readdirSync(dir).filter((f) => f.startsWith('stdin.')).sort().map(read);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr,
    output: result.stdout + result.stderr, calls, stdins };
}

const changes = (calls: string[]) =>
  calls.filter((c) => c.startsWith('kubectl') && / (apply|create|delete|patch|replace|annotate|label|scale|rollout restart)( |$)/.test(c));
const secretObject = (stdins: string[]) =>
  stdins.filter((s) => s.startsWith('{')).map((s) => JSON.parse(s)).find((o) => o.kind === 'Secret');

/** Client-side applies: the Namespace first, the full manifest second. */
const clientApplies = (calls: string[]) => calls.filter((c) => c.startsWith('kubectl') && c.endsWith(' apply -f -'));

describe('deploy-eks.sh', () => {
  it.each([
    ['the server differs', { FAKE_SERVER: 'https://OTHER.gr7.ap-northeast-2.eks.amazonaws.com' }],
    ['the context is missing', { FAKE_SERVER: '' }],
  ])('stops before any change when the kubectl server is not the endpoint of icn-eks-01 in this account: %s', (_, env) => {
    const r = run(['good'], env);
    expect(r.status).not.toBe(0);
    expect(r.calls).toHaveLength(2);
    expect(r.calls[0]).toContain('aws eks describe-cluster --name icn-eks-01');
    expect(r.calls[1]).toContain('config view');
    expect(r.output).toContain('icn-eks-01');
  });

  it('stops when the image tag is not in ECR', () => {
    const r = run(['missing']);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('image tag missing not found or not readable in ECR repository nfm-dashboard-app');
    expect(r.calls.at(-1)).toContain('ecr describe-images');
    expect(changes(r.calls)).toEqual([]);
  });

  it.each([
    ['APP_URL', { FAKE_APP_URL: '' }],
    ['COGNITO_CLIENT_ID', { FAKE_CLIENT_ID: 'None' }],
    ['COGNITO_CLIENT_ID', { FAKE_CLIENT_ID: 'a"b' }],
    ['COGNITO_CLIENT_ID', { FAKE_CLIENT_ID: 'a\\b' }],
    ['COGNITO_DOMAIN', { FAKE_COGNITO_DOMAIN: 'nfm.auth.ap-northeast-2.amazoncognito.com' }],
  ])('stops and names %s when the stack output is unusable (%o)', (name, env) => {
    const r = run(['good'], env as Record<string, string>);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain(name);
    expect(r.calls.filter((c) => c.startsWith('kubectl'))).toHaveLength(1);
  });

  it('--dry-run calls no apply, create, delete or patch', () => {
    const r = run(['--dry-run', 'good']);
    expect(r.output).toContain('fake diff');
    expect(r.status).toBe(0);
    expect(changes(r.calls)).toEqual([]);
    // Metadata only: the value is never read in a dry run.
    expect(r.calls.filter((c) => c.includes('secretsmanager'))).toEqual([
      'aws secretsmanager describe-secret --secret-id nfm-dashboard/origin-verify --region ap-northeast-2']);
    expect(r.output).not.toContain('described-secret-metadata');
  });

  it.each([[['--dry-run', 'good']], [['good']]])(
    'stops before any change when the origin-verify secret cannot be described (%o)', (args) => {
      const r = run(args, { FAKE_DESCRIBE_FAILS: '1' });
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain('secret nfm-dashboard/origin-verify not found or not readable');
      expect(r.calls.at(-1)).toContain('secretsmanager describe-secret');
      expect(changes(r.calls)).toEqual([]);
    });

  it('a failed Secret apply stops before the manifest', () => {
    const r = run(['good'], { FAKE_APPLY_FAILS: 'secret' });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('Secret not applied');
    expect(clientApplies(r.calls)).toHaveLength(1);
    expect(r.calls.some((c) => c.includes('rollout'))).toBe(false);
  });

  it('a failed manifest apply exits non-zero without waiting for a rollout', () => {
    const r = run(['good'], { FAKE_APPLY_FAILS: 'manifest' });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('the manifest was not applied completely');
    expect(clientApplies(r.calls)).toHaveLength(2);
    expect(r.calls.some((c) => c.includes('rollout'))).toBe(false);
  });

  it('--dry-run lists the resources while the namespace does not exist', () => {
    const r = run(['--dry-run', 'good'], { FAKE_NAMESPACE: '' });
    expect(r.status).toBe(0);
    for (const kind of ['Namespace', 'ServiceAccount', 'Service', 'TargetGroupBinding', 'PodDisruptionBudget', 'Deployment']) {
      expect(r.stdout).toMatch(new RegExp(`^ *${kind}/nfm-dashboard$`, 'm'));
    }
    expect(r.calls.some((c) => c.includes(' diff '))).toBe(false);
    expect(changes(r.calls)).toEqual([]);
    expect(r.output).not.toContain(ACCOUNT);
  });

  it('stops when kubectl diff fails with an error', () => {
    const r = run(['good'], { FAKE_DIFF_EXIT: '2' });
    expect(r.status).not.toBe(0);
    expect(changes(r.calls)).toEqual([]);
  });

  it('applies namespace, Secret and manifest in order, then checks rollout and targets', () => {
    const r = run(['good']);
    expect(r.status, r.output).toBe(0);
    const [diffed, namespace, secret, all] = r.stdins;
    expect(namespace).toContain('kind: Namespace');
    expect(namespace).not.toContain('kind: Deployment');
    expect(JSON.parse(secret)).toMatchObject({ kind: 'Secret',
      metadata: { name: 'nfm-dashboard-origin-verify', namespace: 'nfm-dashboard' } });
    expect(all).toBe(diffed);
    expect(all).toContain(`image: ${ACCOUNT}.dkr.ecr.ap-northeast-2.amazonaws.com/nfm-dashboard-app:good\n`);
    expect(all).toContain('value: "https://nfm.example.test"');
    expect(all).toContain('value: "nfm-eks-ekscluster01-iptables=ekscluster01-iptables,');
    expect(all).not.toContain('${');
    for (const call of r.calls.filter((c) => c.startsWith('kubectl'))) {
      expect(call).toMatch(/^kubectl --context icn-eks-01 /);
    }
    const order = r.calls.map((c) => c.match(/ (diff|apply|rollout status|describe-target-health)( |$)/)?.[1])
      .filter(Boolean);
    expect(order).toEqual(['diff', 'apply', 'apply', 'apply', 'rollout status', 'describe-target-health']);
    expect(r.calls.find((c) => c.includes('rollout status'))).toContain('deployment/nfm-dashboard --timeout=10m');
  });

  it('stores the origin-verify value byte for byte, without a trailing newline', () => {
    const r = run(['good']);
    const data = secretObject(r.stdins).data;
    expect(Object.keys(data)).toEqual(['ORIGIN_VERIFY_SECRET']);
    expect(Buffer.from(data.ORIGIN_VERIFY_SECRET, 'base64')).toEqual(Buffer.from(SECRET, 'utf8'));
    expect(r.calls.find((c) => c.includes('--server-side'))).toContain('--field-manager=nfm-dashboard-deploy');
  });

  it('never prints the origin-verify value', () => {
    for (const r of [run(['good']), run(['good'], { FAKE_ROLLOUT_EXIT: '1' })]) {
      const leaked = [SECRET, Buffer.from(SECRET).toString('base64'), 'p"a$s'];
      for (const text of leaked) {
        expect(r.output).not.toContain(text);
        expect(r.calls.join('\n')).not.toContain(text);
      }
    }
  });

  it.each([
    ['the value is empty', {}, ''],
    ['it cannot be read', { FAKE_SECRET_FAILS: '1' }, SECRET],
  ])('stops without writing the Secret when %s', (_, env, secret) => {
    const r = run(['good'], env as Record<string, string>, secret);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('nfm-dashboard/origin-verify');
    expect(secretObject(r.stdins)).toBeUndefined();
    expect(clientApplies(r.calls)).toHaveLength(1); // the Namespace only, not the full manifest
    expect(r.calls.some((c) => c.includes('rollout'))).toBe(false);
  });

  it('a failed rollout exits non-zero and names the next kubectl command', () => {
    const r = run(['good'], { FAKE_ROLLOUT_EXIT: '1' });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/^.*kubectl --context icn-eks-01 -n nfm-dashboard describe pods.*$/m);
  });

  it.each(['healthy', 'healthy,draining', 'healthy,healthy,healthy', 'initial,unhealthy'])(
    'fails unless exactly two targets are healthy (%s)', (states) => {
      const r = run(['good'], { FAKE_STATES: states });
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/kubectl --context icn-eks-01 -n nfm-dashboard describe targetgroupbinding/);
    });

  it('waits for the targets to become healthy', () => {
    const r = run(['good'], { FAKE_STATES: 'initial,initial healthy,healthy',
      TARGET_WAIT_SECONDS: '10', TARGET_POLL_SECONDS: '0' });
    expect(r.status, r.output).toBe(0);
    expect(r.calls.filter((c) => c.includes('describe-target-health'))).toHaveLength(2);
  });

  it.each([[[]], [['--dry-run']], [['a', 'b']], [['--force', 'good']], [['bad tag']]])(
    'rejects the arguments %o without any call', (args) => {
      const r = run(args);
      expect(r.status).not.toBe(0);
      expect(r.calls).toEqual([]);
    });

  it('the placeholders in k8s/nfm-dashboard.yaml are exactly the ones the script fills', () => {
    const names = (text: string) => [...new Set([...text.matchAll(/\$\{([A-Z_]+)\}/g)].map((m) => m[1]))].sort();
    const list = fs.readFileSync(SCRIPT, 'utf8').match(/envsubst '([^']+)'/)?.[1] ?? '';
    expect(names(list)).toHaveLength(7);
    expect(names(list)).toEqual(names(fs.readFileSync(path.join(ROOT, 'k8s/nfm-dashboard.yaml'), 'utf8')));
  });

  it('is executable', () => {
    expect(fs.statSync(SCRIPT).mode & 0o111).not.toBe(0);
  });
});
