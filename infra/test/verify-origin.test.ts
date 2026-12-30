import { describe, it, expect, afterEach } from 'vitest';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';

// Runs scripts/verify-origin.sh against a local server that answers like the dashboard.
const SCRIPT = path.join(__dirname, '../../scripts/verify-origin.sh');
const TOKEN = 'eyJhbGciOi.eyJzdWIiOiJ4In0.c2ln-_';

interface Answer { status: number; body?: string; delayMs?: number; location?: string }
interface Seen { method: string; url: string; cookie: boolean; body: string }
type Override = (seen: Seen) => Answer | undefined;

const sse = (...events: string[]) => events.map((e) => `event: ${e}\ndata: {"delta":"SECRET-BODY"}\n\n`).join('');
const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const TOOL = frame('status', { stage: 'tool:top_talkers' });
const FALLBACK = frame('status', { stage: 'fallback' });
/** An answer that used one tool, followed by these events. */
const answered = (...events: string[]) => frame('status', { stage: 'connecting' }) + TOOL + sse(...events);
const CHAT_OK = answered('chunk', 'chunk', 'followups', 'done');

function normal({ method, url, cookie }: Seen): Answer {
  const { pathname } = new URL(url, 'http://x');
  if (pathname === '/api/health' || pathname === '/login') return { status: 200, body: 'ok' };
  if (!cookie) return { status: 401, body: '{"error":"unauthorized"}' };
  if (method === 'POST' && pathname === '/api/ai') return { status: 200, body: CHAT_OK };
  return { status: 200, body: '{}' };
}

const cleanup: Array<() => void> = [];
afterEach(() => { for (const fn of cleanup.splice(0)) fn(); });

interface Options { override?: Override; cookie?: string | null; expires?: number; url?: string;
  env?: Record<string, string> }

async function run({ override, cookie = TOKEN, expires = Date.now() / 1000 + 3600, url, env }: Options = {}) {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const request = { method: req.method!, url: req.url!, body,
        cookie: req.headers.cookie === `nfm_id_token=${TOKEN}` };
      seen.push(request);
      const answer = override?.(request) ?? normal(request);
      setTimeout(() => {
        res.writeHead(answer.status, answer.location ? { location: answer.location } : {});
        res.end(answer.body);
      }, answer.delayMs ?? 0);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-origin-'));
  cleanup.push(() => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const authFile = path.join(dir, 'auth.json');
  if (cookie !== null) {
    fs.writeFileSync(authFile, JSON.stringify({ cookies: [
      { name: 'other', value: 'x' }, { name: 'nfm_id_token', value: cookie, expires }] }));
  }
  // A curl that records its arguments, then runs the real one.
  const realCurl = process.env.PATH!.split(':').map((p) => path.join(p, 'curl')).find((p) => fs.existsSync(p))!;
  fs.writeFileSync(path.join(dir, 'curl'),
    `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "${dir}/curl.log"\nexec ${realCurl} "$@"\n`, { mode: 0o755 });

  const base = url ?? `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const child = spawn('bash', [SCRIPT, base], {
    env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir, VERIFY_AUTH_FILE: authFile, ...env } });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  const status = await new Promise<number | null>((resolve) => child.on('close', resolve));
  const curlLog = path.join(dir, 'curl.log');
  return { status, output, seen, curlArgs: fs.existsSync(curlLog) ? fs.readFileSync(curlLog, 'utf8') : '',
    failed: output.split('\n').filter((l) => l.startsWith('FAIL')) };
}

const on = (match: (s: Seen) => boolean, answer: Answer): Override => (s) => (match(s) ? answer : undefined);
const get = (url: string | RegExp, cookie: boolean) => (s: Seen) => s.method === 'GET' && s.cookie === cookie
  && (typeof url === 'string' ? s.url === url : url.test(s.url));
const SCORECARD = '/api/analytics/scorecard?buckets=12';
const COST = '/api/analytics/cost?buckets=2016';
// The script takes the date when it runs, which can be a day later than this module was loaded.
const HISTORY = /^\/api\/history\?from=(\d{4}-\d{2}-\d{2})&to=\1&limit=1$/;
const chat = (s: Seen) => s.method === 'POST';

describe('verify-origin.sh', () => {
  it('passes when every expectation holds, asking the chat once', async () => {
    const r = await run();
    expect(r.status, r.output).toBe(0);
    expect(r.seen.map((s) => `${s.method} ${s.url} ${s.cookie}`)).toEqual([
      'GET /api/health false', 'GET /login false', `GET ${SCORECARD} false`, `GET ${SCORECARD} true`,
      `GET ${COST} true`, expect.any(String), 'POST /api/ai true']);
    expect(r.seen[5].url).toMatch(HISTORY);
    expect(r.seen[5]).toMatchObject({ method: 'GET', cookie: true });
    const body = JSON.parse(r.seen.at(-1)!.body);
    expect(body.messages).toEqual([{ role: 'user', content: expect.any(String) }]);
    expect(r.output.split('\n').filter((l) => l.startsWith('ok '))).toHaveLength(7);
    expect(r.output).toMatch(/^ok +POST \/api\/ai \(cookie\) +200 +[\d.]+s +chunks=2 first_chunk=[\d.]+s +tools=1$/m);
  });

  it('counts every tool call', async () => {
    const r = await run({ override: on(chat, { status: 200, body: TOOL + CHAT_OK }) });
    expect(r.status, r.output).toBe(0);
    expect(r.output).toContain('tools=2');
  });

  it('reads the stages from status events only, not from the answer text', async () => {
    const quoted = ['{"stage":"tool:x"}', '{"stage":"fallback"}']
      .map((delta) => frame('chunk', { delta }) + `event: chunk\ndata: ${delta}\n\n`).join('');
    const passing = await run({ override: on(chat, { status: 200, body: TOOL + quoted + sse('done') }) });
    expect(passing.status, passing.output).toBe(0);
    expect(passing.output).toContain('tools=1');
    const failing = await run({ override: on(chat, { status: 200, body: quoted + sse('done') }) });
    expect(failing.status, failing.output).toBe(1);
    expect(failing.output).toContain('tools=0');
  });

  it('keeps the cookie and the response bodies out of arguments and output', async () => {
    const r = await run({ override: on(chat, { status: 200, body: answered('chunk', 'error') }) });
    expect(r.curlArgs).not.toContain(TOKEN);
    expect(r.output).not.toContain(TOKEN);
    expect(r.output).not.toContain('SECRET-BODY');
    expect(r.curlArgs).not.toMatch(/(^| )(-L|--location|--retry)( |$)/m);
  });

  it.each<[string, (s: Seen) => boolean, Answer, string]>([
    ['health', get('/api/health', false), { status: 503 }, 'GET /api/health'],
    ['login page', get('/login', false), { status: 302, location: '/api/health' }, 'GET /login'],
    ['open API', get(SCORECARD, false), { status: 200 }, `GET ${SCORECARD} (no cookie)`],
    ['scorecard', get(SCORECARD, true), { status: 401 }, `GET ${SCORECARD} (cookie)`],
    ['cost', get(COST, true), { status: 500 }, `GET ${COST} (cookie)`],
    ['history', get(HISTORY, true), { status: 500 }, 'GET /api/history?from='],
    ['chat status', chat, { status: 502 }, 'POST /api/ai'],
    ['one chunk', chat, { status: 200, body: answered('chunk', 'done') }, 'POST /api/ai'],
    ['no done', chat, { status: 200, body: answered('chunk', 'chunk') }, 'POST /api/ai'],
    ['two done', chat, { status: 200, body: answered('chunk', 'chunk', 'done', 'done') }, 'POST /api/ai'],
    ['error event', chat, { status: 200, body: answered('chunk', 'chunk', 'error', 'done') }, 'POST /api/ai'],
    ['no tool call', chat, { status: 200, body: sse('status', 'chunk', 'chunk', 'done') }, 'POST /api/ai'],
    ['gateway fallback', chat, { status: 200, body: FALLBACK + CHAT_OK }, 'POST /api/ai'],
  ])('fails on %s alone and names the request', async (_, match, answer, name) => {
    const r = await run({ override: on(match, answer) });
    expect(r.status, r.output).toBe(1);
    expect(r.failed).toHaveLength(1);
    expect(r.failed[0]).toContain(name);
    expect(r.failed[0]).toContain('expected');
    expect(r.seen).toHaveLength(7);
  });

  it('fails a request that does not answer in time', async () => {
    const r = await run({ override: on(get(COST, true), { status: 200, delayMs: 3000 }),
      env: { VERIFY_TIMEOUT_SECONDS: '1' } });
    expect(r.status).toBe(1);
    expect(r.failed).toHaveLength(1);
    expect(r.failed[0]).toContain(COST);
    expect(r.seen).toHaveLength(7);
  });

  it('allows 60 s per request and 310 s for the chat', async () => {
    const lines = (await run()).curlArgs.trim().split('\n');
    expect(lines.map((l) => l.match(/--max-time (\d+)/)?.[1])).toEqual(['60', '60', '60', '60', '60', '60', '310']);
  });

  it.each<[string, Options]>([
    ['is missing', { cookie: null }],
    ['has expired', { expires: Date.now() / 1000 - 10 }],
    ['has no login cookie', { cookie: '' }],
  ])('stops when the cookie file %s', async (_, options) => {
    const r = await run(options);
    expect(r.status).toBe(1);
    expect(r.output).toContain('smoke.sh');
    expect(r.output).not.toContain(TOKEN);
    expect(r.seen).toEqual([]);
  });

  it.each(['http://example.com', 'http://localhost.example.com', 'http://localhost@example.com',
    'ftp://127.0.0.1', 'example.com'])('refuses %s before reading the cookie', async (url) => {
    // No cookie file: a script that read it first would report that instead.
    const r = await run({ url, cookie: null });
    expect(r.status).not.toBe(0);
    expect(r.output).toContain('https');
    expect(r.output).not.toContain('smoke.sh');
    expect(r.curlArgs).toBe('');
  });

  it('is executable', () => {
    expect(fs.statSync(SCRIPT).mode & 0o111).not.toBe(0);
  });
});
