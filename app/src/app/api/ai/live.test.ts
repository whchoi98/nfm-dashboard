// @vitest-environment node
// The AI question with everything of ours in place: only the AWS clients and fetch are replaced.
import { getEventListeners } from 'node:events';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

setFlagsFromString('--expose_gc');
const collectGarbage = runInNewContext('gc') as () => void;

type Send = (command: { input: Record<string, unknown> }, options?: { abortSignal?: AbortSignal }) => Promise<unknown>;
const bedrock = vi.hoisted(() => ({ stream: vi.fn<Send>(), once: vi.fn<Send>() }));
vi.mock('@aws-sdk/client-bedrock-runtime', () => {
  class ConverseCommand { constructor(public input: Record<string, unknown>) {} }
  class ConverseStreamCommand extends ConverseCommand {}
  return { ConverseCommand, ConverseStreamCommand, BedrockRuntimeClient: class {
    send: Send = (command, options) =>
      (command instanceof ConverseStreamCommand ? bedrock.stream : bedrock.once)(command, options);
  } };
});
const GATEWAY = 'https://gateway.example/mcp';
vi.mock('@aws-sdk/client-ssm', () => ({
  SSMClient: class { send = async () => ({ Parameter: { Value: GATEWAY } }); },
  GetParameterCommand: class {},
}));
vi.mock('@aws-sdk/credential-provider-node', () => ({
  defaultProvider: () => async () => ({ accessKeyId: 'test', secretAccessKey: 'test' }),
}));

const TOOL = 'nfm-mcp-target___list_monitors';
const callsTool = [
  { contentBlockStart: { contentBlockIndex: 0, start: { toolUse: { toolUseId: 't1', name: TOOL } } } },
  { messageStop: { stopReason: 'tool_use' } },
];
const answers = [
  { contentBlockDelta: { contentBlockIndex: 0, delta: { text: 'Answer.' } } },
  { messageStop: { stopReason: 'end_turn' } },
];

const gateway = {
  list: () => Response.json({ result: { tools: [{ name: TOOL, inputSchema: {} }] } }),
  call: (): Response | Promise<Response> => Response.json({ result: { content: [{ type: 'text', text: '[]' }] } }),
};
const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
  (JSON.parse(init.body as string).method === 'tools/list' ? gateway.list() : gateway.call()));
const working = { ...gateway };

let POST: typeof import('./route').POST;
beforeEach(async () => {
  vi.resetModules(); // the tool list is kept in the module
  ({ POST } = await import('./route'));
  Object.assign(gateway, working);
  bedrock.stream.mockReset();
  bedrock.once.mockReset().mockResolvedValue({ output: { message: { content: [{ text: 'What next?' }] } } });
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** One list of events per model call. */
const turns = (...lists: object[][]) => {
  for (const events of lists) {
    bedrock.stream.mockResolvedValueOnce({ stream: (async function* () { yield* events; })() });
  }
};
const ask = (signal?: AbortSignal) => POST(new NextRequest('https://app.example/api/ai', {
  method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'q' }], lang: 'en' }), signal }));
const events = async (res: Response) => [...(await res.text()).matchAll(/^event: (.+)\ndata: (.+)$/gm)]
  .map((m) => ({ event: m[1], data: JSON.parse(m[2]) as Record<string, unknown> }));

it('says whether the tool list came from the cache', async () => {
  turns(answers, answers);
  const ready = async () => (await events(await ask())).find((e) => e.event === 'tools_ready')!.data;
  expect(await ready()).toEqual({ count: 1, ms: expect.any(Number), cached: false });
  expect(await ready()).toEqual({ count: 1, ms: expect.any(Number), cached: true });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it.each([
  ['answers 503', () => new Response('down', { status: 503 }), false],
  ['cannot be reached', () => Promise.reject(new TypeError('fetch failed')), false],
  ['delivers the call and the tool fails',
    () => Response.json({ result: { isError: true, content: [{ type: 'text', text: 'no such monitor' }] } }), true],
])('a gateway that %s: tool_end says whether the call was delivered', async (_, call, delivered) => {
  turns(answers, callsTool, answers);
  await events(await ask()); // the tool list is in the cache from here on
  gateway.call = call;
  const sent = await events(await ask());
  expect(sent.find((e) => e.event === 'tools_ready')!.data.cached).toBe(true);
  expect(sent.filter((e) => e.event === 'tool_end').map((e) => e.data))
    .toEqual([{ name: TOOL, call: 0, ok: false, delivered, ms: expect.any(Number) }]);
  expect(sent.at(-1)).toMatchObject({ event: 'done', data: { content: 'Answer.' } });
});

describe.each(['the request is aborted', 'the stream is cancelled'])('a question that nobody waits for: %s', (way) => {
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  let request: AbortController;
  let logged: ReturnType<typeof vi.spyOn>[];
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }); // counts the keepalive
    logged = [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn')];
    request = new AbortController();
  });
  const start = async () => { reader = (await ask(request.signal)).body!.getReader(); };
  const until = async (event: string) => {
    for (let text = ''; !text.includes(`event: ${event}\n`);) {
      const { value, done } = await reader.read();
      if (done) throw new Error(`the stream ended before ${event}`);
      text += new TextDecoder().decode(value);
    }
  };
  const stop = async () => {
    if (way === 'the request is aborted') request.abort();
    else await reader.cancel();
  };
  /** Everything that a finished or a waiting promise would still start has started by then. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  const aborted = (call?: Parameters<Send>) => call?.[1]?.abortSignal?.aborted;
  const expectSilence = () => {
    expect(vi.getTimerCount(), 'keepalive timers').toBe(0);
    for (const log of logged) expect(log).not.toHaveBeenCalled();
  };

  it.each(['breaks', 'just ends'])('while the model answers, and its stream %s', async (end) => {
    bedrock.stream.mockImplementationOnce(async (_command, options) => ({ stream: (async function* () {
      yield answers[0];
      await new Promise((resolve) => options?.abortSignal?.addEventListener('abort', resolve));
      if (end === 'breaks') throw new DOMException('Request aborted', 'AbortError');
    })() }));
    await start();
    await until('chunk');
    expect(aborted(bedrock.stream.mock.calls[0])).toBe(false);
    await stop();
    await settle();
    expect(aborted(bedrock.stream.mock.calls[0])).toBe(true);
    expect(bedrock.stream).toHaveBeenCalledTimes(1);
    expect(bedrock.once).not.toHaveBeenCalled();
    expectSilence();
  });

  it('while two tools run: both end, and no model call follows', async () => {
    turns([callsTool[0], { contentBlockStart: { contentBlockIndex: 1, start: { toolUse: { toolUseId: 't2', name: TOOL } } } },
      callsTool[1]], answers);
    const finish: ((r: Response) => void)[] = [];
    gateway.call = () => new Promise((resolve) => { finish.push(resolve); });
    await start();
    await until('status');
    await vi.waitFor(() => expect(fetchMock, 'the tool list and both tools').toHaveBeenCalledTimes(3));
    await stop();
    expect(vi.getTimerCount(), 'keepalive timers').toBe(0);
    for (const answer of finish) answer(working.call() as Response);
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(bedrock.stream).toHaveBeenCalledTimes(1);
    expectSilence();
  });

  it('while the model answers, after the memory was cleaned up', async () => {
    bedrock.stream.mockImplementationOnce(async (_command, options) => ({ stream: (async function* () {
      yield answers[0];
      await new Promise((resolve) => options?.abortSignal?.addEventListener('abort', resolve));
    })() }));
    await start();
    await until('chunk');
    await settle(); // nothing but the route itself holds the request any more
    collectGarbage();
    await stop();
    await settle();
    expect(aborted(bedrock.stream.mock.calls[0])).toBe(true);
    expectSilence();
  });

  it('while the tool list is read: the model is not called', async () => {
    let finish!: (r: Response) => void;
    gateway.list = () => new Promise<Response>((resolve) => { finish = resolve; }) as unknown as Response;
    turns(answers);
    await start();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await stop();
    finish(working.list());
    await settle();
    expect(bedrock.stream).not.toHaveBeenCalled();
    expectSilence();
  });

  it('while the follow-up questions are written: that call ends as well', async () => {
    turns(answers);
    bedrock.once.mockReset().mockImplementationOnce((_command, options) => new Promise((_resolve, reject) => {
      options?.abortSignal?.addEventListener('abort', () => reject(new DOMException('Request aborted', 'AbortError')));
    }));
    await start();
    await until('chunk');
    await vi.waitFor(() => expect(bedrock.once).toHaveBeenCalledTimes(1));
    await stop();
    await settle();
    expect(aborted(bedrock.once.mock.calls[0])).toBe(true);
    expectSilence();
  });
});

it('a question that is read to its end aborts nothing', async () => {
  const request = new AbortController();
  turns(callsTool, answers);
  expect((await events(await ask(request.signal))).at(-1)!.event).toBe('done');
  for (const [, options] of [...bedrock.stream.mock.calls, ...bedrock.once.mock.calls]) {
    expect(options?.abortSignal?.aborted).toBe(false);
  }
});

it('a finished question leaves no listener behind, which would keep its conversation in memory', async () => {
  turns(answers);
  expect((await events(await ask())).at(-1)!.event).toBe('done');
  const signal = bedrock.stream.mock.calls[0][1]!.abortSignal!;
  expect(getEventListeners(signal, 'abort')).toHaveLength(0);
});
