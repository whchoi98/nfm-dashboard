// @vitest-environment node
// The client against a real HTTP server that plays the Decider.
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANALYSIS_KINDS } from './types';

const QUESTION = 'secret-workload의 재전송 원인은 무엇인가요?';

let server: Server;
let url: string;
let requests: { path: string; body: Record<string, never> }[];
let answer: (res: ServerResponse) => void;
let askDecider: typeof import('./decider').askDecider;
let logged: string[];

const json = (body: unknown, status = 200) => (res: ServerResponse) => {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
};
const answers = (kind: object, deep = 0.05, resources = 0.05) => json({
  answers: { kind, deep: { noul: deep }, resources: { noul: resources } }, latency_ms: 161 });
const cost = { choice: 'cost', confidence: 0.91, probabilities: {} };

beforeEach(async () => {
  requests = [];
  answer = answers(cost);
  server = createServer((req, res) => {
    let text = '';
    req.on('data', (part) => { text += part; }).on('end', () => {
      requests.push({ path: `${req.method} ${req.url}`, body: JSON.parse(text) });
      answer(res);
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.stubEnv('DECIDER_URL', url);
  vi.resetModules(); // the count of failures is kept in the module
  ({ askDecider } = await import('./decider'));
  logged = [];
  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => { logged.push(parts.map(String).join(' ')); });
  }
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  server.closeAllConnections();
  await new Promise((resolve) => { server.close(resolve); });
});

const ask = (signal = new AbortController().signal) => askDecider(QUESTION, signal);

describe('askDecider', () => {
  it('asks three questions in one request and takes the choice', async () => {
    expect(await ask()).toEqual({ by: 'decider', state: 'answered', kind: 'cost', confidence: 0.91, deep: false,
      resources: false, ms: expect.any(Number) });
    expect(requests).toHaveLength(1);
    const { path, body } = requests[0] as unknown as { path: string; body: {
      state: string; questions: Record<string, { type: string; instructions: string; criteria?: object }> } };
    expect(path).toBe('POST /v1/systemone');
    expect(body.state).toBe(QUESTION);
    expect(Object.entries(body.questions).map(([name, q]) => [name, q.type]))
      .toEqual([['kind', 'choice'], ['deep', 'noul'], ['resources', 'noul']]);
    expect(Object.keys(body.questions.kind.criteria!)).toEqual([...ANALYSIS_KINDS]);
  });

  it.each([[0.95, true], [0.6, true], [0.35, true], [0.1, false], [0, false]])(
    'an answer of %d to the yes and no questions is %s: when it is unsure the careful side counts', async (p, want) => {
      answer = answers(cost, p, p);
      expect(await ask()).toMatchObject({ state: 'answered', deep: want, resources: want });
    });

  it('a confidence below 0.6 is unsure and names no kind; it is no failure', async () => {
    answer = answers({ choice: 'cost', confidence: 0.59 });
    for (let i = 0; i < 5; i++) expect(await ask()).toMatchObject({ state: 'unsure', kind: null, confidence: 0.59 });
    expect(requests).toHaveLength(5);
  });

  it.each<[string, (res: ServerResponse) => void]>([
    ['a kind that is not in the list', answers({ choice: 'delete', confidence: 0.99 })],
    ['a confidence that is no number', answers({ choice: 'cost', confidence: 'high' })],
    ['an answer without the yes and no questions', json({ answers: { kind: cost } })],
    ['no answers', json({ detail: 'busy' })],
    ['broken JSON', (res) => { res.end('{"answers": {"kind"'); }],
    ['status 500', json({ answers: {} }, 500)],
    ['a closed connection', (res) => { res.destroy(); }],
  ])('%s is an error, never a kind', async (_, reply) => {
    answer = reply;
    expect(await ask()).toMatchObject({ state: 'error', kind: null, confidence: null });
  });

  it('waits one second and not longer', async () => {
    answer = () => {};
    const start = Date.now();
    expect(await ask()).toMatchObject({ state: 'timeout', kind: null });
    expect(Date.now() - start).toBeGreaterThanOrEqual(950);
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it('a server that is down is an error', async () => {
    vi.stubEnv('DECIDER_URL', 'http://127.0.0.1:9');
    expect(await ask()).toMatchObject({ state: 'error' });
    vi.stubEnv('DECIDER_URL', 'not a url');
    expect(await ask()).toMatchObject({ state: 'error' });
  });

  it('without DECIDER_URL nothing is asked or logged', async () => {
    for (const value of ['', '  ']) {
      vi.stubEnv('DECIDER_URL', value);
      expect(await ask()).toEqual({ by: 'decider', state: 'not_configured', kind: null, confidence: null, deep: false,
        resources: false, ms: null });
    }
    expect(requests).toHaveLength(0);
    expect(logged).toEqual([]);
  });

  it('is not called for 30 s after three failures in a row, then once again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const broken = json({}, 500);
    answer = broken;
    await ask();
    await ask();
    answer = answers(cost);
    await ask(); // a good answer starts the count again
    answer = broken;
    for (let i = 0; i < 3; i++) expect(await ask()).toMatchObject({ state: 'error' });
    expect(requests).toHaveLength(6);

    vi.advanceTimersByTime(29_000);
    expect(await ask()).toMatchObject({ state: 'paused', kind: null, ms: null });
    expect(requests).toHaveLength(6);

    vi.advanceTimersByTime(1_100);
    expect(await ask()).toMatchObject({ state: 'error' }); // still broken: one try, then it pauses again
    expect(await ask()).toMatchObject({ state: 'paused' });
    vi.advanceTimersByTime(30_100);
    answer = answers(cost);
    expect(await ask()).toMatchObject({ state: 'answered' });
    expect(await ask()).toMatchObject({ state: 'answered' });
    expect(requests).toHaveLength(9);
  });

  it('a question that the user stopped throws and counts as no failure', async () => {
    answer = () => {};
    for (let i = 0; i < 4; i++) {
      const stop = new AbortController();
      const asked = ask(stop.signal);
      await vi.waitFor(() => expect(requests).toHaveLength(i + 1));
      stop.abort();
      await expect(asked).rejects.toThrow();
    }
    answer = answers(cost);
    expect(await ask()).toMatchObject({ state: 'answered' });
    expect(logged).toHaveLength(1);
  });

  it('logs the state, the kind, the confidence and the time, and nothing of the question', async () => {
    await ask();
    answer = (res) => { res.end(`{"echo": "${QUESTION}"`); };
    await ask();
    expect(logged).toHaveLength(2);
    expect(JSON.parse(logged[0])).toEqual({ event: 'decider', state: 'answered', kind: 'cost', confidence: 0.91,
      deep: false, resources: false, ms: expect.any(Number) });
    expect(JSON.parse(logged[1])).toMatchObject({ event: 'decider', state: 'error' });
    expect(logged.join()).not.toMatch(/secret|재전송/);
  });
});
