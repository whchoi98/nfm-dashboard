// @vitest-environment node
// The AI question with everything of ours in place: only the AWS clients and fetch are replaced.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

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
    .toEqual([{ name: TOOL, ok: false, delivered, ms: expect.any(Number) }]);
  expect(sent.at(-1)).toMatchObject({ event: 'done', data: { content: 'Answer.' } });
});
