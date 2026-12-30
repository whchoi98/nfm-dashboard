// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { sendConverseStream } from '@/lib/bedrock';
import { callTool, listTools } from '@/lib/mcp-client';
import { generateFollowups } from '@/lib/followups';
import { answerStyle } from '@/lib/ai-style';
import { POST } from './route';

vi.mock('@/lib/bedrock', () => ({ MODEL_ID: 'test-model', sendConverseStream: vi.fn() }));
vi.mock('@/lib/ssm', () => ({ getParam: vi.fn(async () => 'https://gateway.example') }));
vi.mock('@/lib/followups', () => ({ generateFollowups: vi.fn(async () => []) }));
vi.mock('@/lib/mcp-client', () => ({
  listTools: vi.fn(async () => ({ tools: [], cached: false })),
  toBedrockTools: () => [{ toolSpec: { name: 'nfm', description: 'd', inputSchema: { json: {} } } }],
  callTool: vi.fn(async () => ({ text: 'tool output', isError: false })),
}));

type Params = Parameters<typeof sendConverseStream>[0];

/** Queue one model turn per event list; returns the captured request params. */
function mockTurns(...turns: unknown[][]): Params[] {
  const requests: Params[] = [];
  vi.mocked(sendConverseStream).mockImplementation(async (params) => {
    requests.push(structuredClone(params));
    const events = turns[requests.length - 1];
    return { modelId: 'test-model', response: { stream: (async function* () { yield* events; })() } } as never;
  });
  return requests;
}

const ask = async () => {
  const res = await POST(new NextRequest('https://app.example/api/ai', {
    method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'q' }], lang: 'en' }) }));
  return res.text();
};

/** The events of the stream in order, keepalives included. */
const events = (sse: string) => [...sse.matchAll(/^event: (.+)\ndata: (.+)$/gm)]
  .map((m) => ({ event: m[1], data: JSON.parse(m[2]) as Record<string, unknown> }));

const delta = (contentBlockIndex: number, d: unknown) => ({ contentBlockDelta: { contentBlockIndex, delta: d } });

describe('POST /api/ai', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(callTool).mockReset().mockImplementation(async () => ({ text: 'tool output', isError: false }));
  });

  it('echoes reasoning blocks unmodified, in order, with the tool results', async () => {
    const redacted = new Uint8Array([1, 2]);
    const requests = mockTurns([
      delta(0, { reasoningContent: { text: 'think' } }),
      delta(0, { reasoningContent: { text: 'ing' } }),
      delta(0, { reasoningContent: { signature: 'sig-0' } }),
      delta(1, { reasoningContent: { redactedContent: redacted } }),
      delta(2, { text: 'Checking. ' }),
      delta(3, { reasoningContent: { signature: 'sig-3' } }), // display omitted: signature only
      { contentBlockStart: { contentBlockIndex: 4, start: { toolUse: { toolUseId: 't1', name: 'nfm' } } } },
      delta(4, { toolUse: { input: '{"a":' } }),
      delta(4, { toolUse: { input: '1}' } }),
      { messageStop: { stopReason: 'tool_use' } },
    ], [
      delta(0, { reasoningContent: { text: 'more', signature: 'sig' } }),
      delta(1, { text: 'Answer.' }),
      { messageStop: { stopReason: 'end_turn' } },
    ]);
    const sse = await ask();

    expect(requests).toHaveLength(2);
    expect(requests[0].system![0].text).toContain(answerStyle('en'));
    expect(requests[1].messages!.slice(1)).toEqual([
      { role: 'assistant', content: [
        { reasoningContent: { reasoningText: { text: 'thinking', signature: 'sig-0' } } },
        { reasoningContent: { redactedContent: redacted } },
        { text: 'Checking. ' },
        { reasoningContent: { reasoningText: { text: '', signature: 'sig-3' } } },
        { toolUse: { toolUseId: 't1', name: 'nfm', input: { a: 1 } } },
      ] },
      { role: 'user', content: [{ toolResult: { toolUseId: 't1', content: [{ text: 'tool output' }] } }] },
      { role: 'assistant', content: [{ text: expect.any(String) }] },
      { role: 'user', content: [{ text: expect.any(String) }] },
    ]);
    expect(callTool).toHaveBeenCalledWith('https://gateway.example', 'nfm', { a: 1 });
    // Reasoning never reaches the answer text.
    // A new turn starts a new paragraph: "Checking. ## Result" would not be a heading.
    expect(sse).toContain('"content":"Checking. \\n\\nAnswer."');
    expect(sse).toContain('{"delta":"\\n\\nAnswer."}');
    expect(sse).not.toContain('think');
  });

  const toolTurn = (id: string) => [
    { contentBlockStart: { contentBlockIndex: 0, start: { toolUse: { toolUseId: id, name: 'nfm' } } } },
    { messageStop: { stopReason: 'tool_use' } },
  ];
  const answer = [delta(0, { text: 'Answer.' }), { messageStop: { stopReason: 'end_turn' } }];

  it('ends every request after a tool call with user text, so Bedrock streams the answer', async () => {
    const requests = mockTurns(toolTurn('t1'), toolTurn('t2'), answer);
    await ask();
    const shape = requests.map((r) => r.messages!.map((m) => `${m.role}:${m.content!.map((b) => Object.keys(b)[0])}`));
    const tail = ['assistant:text', 'user:text'];
    const second = ['user:text', 'assistant:toolUse', 'user:toolResult', ...tail];
    expect(shape).toEqual([
      ['user:text'],
      second,
      [...second, 'assistant:toolUse', 'user:toolResult', ...tail],
    ]);
    // Bedrock refuses a reasoning block whose conversation changed before it.
    for (let i = 1; i < requests.length; i++) {
      const before = requests[i - 1].messages!;
      expect(requests[i].messages!.slice(0, before.length)).toEqual(before);
    }
  });

  it('tells the page when the tools are done and the model works on the results', async () => {
    mockTurns(toolTurn('t1'), answer);
    const sse = await ask();
    const order = ['"tool:nfm"', '"analyzing"', '"delta":"Answer."'].map((part) => sse.indexOf(part));
    expect(order).toEqual([...order].sort((x, y) => x - y));
    expect(order[0]).toBeGreaterThan(-1);
  });

  it('sends tools_ready once, after the tool list and before the first model call', async () => {
    const order: string[] = [];
    vi.mocked(listTools).mockImplementationOnce(async () => { order.push('list'); return { tools: [], cached: false }; });
    mockTurns(toolTurn('t1'), answer);
    const model = vi.mocked(sendConverseStream).getMockImplementation()!;
    vi.mocked(sendConverseStream).mockImplementation((params) => { order.push('model'); return model(params); });
    const sent = events(await ask());

    expect(order).toEqual(['list', 'model', 'model']);
    const ready = sent.filter((e) => e.event === 'tools_ready');
    expect(ready.map((e) => e.data)).toEqual([{ count: 1, ms: expect.any(Number), cached: false }]);
    // Before anything the model caused.
    expect(sent.slice(0, 3).map((e) => e.data.stage ?? e.event)).toEqual(['connecting', 'tools_ready', 'tool:nfm']);
  });

  /** One model turn that asks for a tool per name, with the given input text. */
  const toolsTurn = (...tools: [name: string, input: string][]) => [
    ...tools.flatMap(([name, input], i) => [
      { contentBlockStart: { contentBlockIndex: i, start: { toolUse: { toolUseId: `t${i}`, name } } } },
      delta(i, { toolUse: { input } }),
    ]),
    { messageStop: { stopReason: 'tool_use' } },
  ];

  it('sends tool_end after each tool with ok and ms, in call order', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.mocked(callTool).mockImplementation(async (_url, name) => {
      vi.advanceTimersByTime(name === 'first' ? 1200 : 300);
      return { text: 'ok', isError: false };
    });
    mockTurns(toolsTurn(['first', '{}'], ['second', '{}']), answer);
    const sent = events(await ask());

    expect(sent.filter((e) => e.event === 'tool_end' || String(e.data.stage).startsWith('tool:'))
      .map((e) => e.data.stage ?? e.data)).toEqual([
      'tool:first', { name: 'first', ok: true, delivered: true, ms: 1200 },
      'tool:second', { name: 'second', ok: true, delivered: true, ms: 300 },
    ]);
  });

  it('ok is false when the call throws, when the MCP result has isError and when the tool input is not JSON; the answer continues', async () => {
    vi.mocked(callTool)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ text: 'no such pod', isError: true });
    mockTurns(toolsTurn(['throws', '{}'], ['iserror', '{}'], ['badjson', '{"a":']), answer);
    const sent = events(await ask());

    // Only the call that threw did not get through the gateway. Input that is not JSON is never sent.
    expect(sent.filter((e) => e.event === 'tool_end').map((e) => [e.data.name, e.data.ok, e.data.delivered]))
      .toEqual([['throws', false, false], ['iserror', false, true], ['badjson', false, true]]);
    expect(callTool).toHaveBeenCalledTimes(2);
    expect(sent.at(-1)).toMatchObject({ event: 'done', data: { content: 'Answer.' } });
    // The event carries no error text.
    expect(JSON.stringify(sent.filter((e) => e.event === 'tool_end'))).not.toMatch(/boom|no such pod|JSON/);
  });

  it('the text of an isError result still reaches the model', async () => {
    vi.mocked(callTool).mockResolvedValueOnce({ text: 'no such pod', isError: true });
    const requests = mockTurns(toolTurn('t1'), answer);
    await ask();
    expect(requests[1].messages![2]).toEqual(
      { role: 'user', content: [{ toolResult: { toolUseId: 't1', content: [{ text: 'no such pod' }] } }] });
  });

  it('fallback sends no tools_ready', async () => {
    vi.mocked(listTools).mockRejectedValueOnce(new Error('gateway down'));
    mockTurns(answer);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const sent = events(await ask());
    err.mockRestore();
    expect(sent.some((e) => e.data.stage === 'fallback')).toBe(true);
    expect(sent.some((e) => e.event === 'tools_ready')).toBe(false);
  });

  it('reports an error when the model still wants tools at the last turn', async () => {
    const requests = mockTurns(...Array.from({ length: 9 }, (_, i) => [delta(0, { text: 'Checking.' }), ...toolTurn(`t${i}`)]));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const sse = await ask();
    err.mockRestore();
    expect(requests).toHaveLength(8);
    expect(callTool).toHaveBeenCalledTimes(7); // nobody would read the results of the eighth
    expect(sse).toContain('event: error');
    expect(sse).not.toContain('event: done');
  });

  it('sends an explicit effort and no sampling params', async () => {
    const requests = mockTurns([delta(0, { text: 'hi' }), { messageStop: { stopReason: 'end_turn' } }]);
    await ask();
    expect(requests[0].additionalModelRequestFields).toEqual({ output_config: { effort: 'medium' } });
    expect(requests[0].inferenceConfig).toBeUndefined();
  });

  it('reports a turn without text (e.g. refusal) as an error, not an empty answer', async () => {
    mockTurns([{ messageStop: { stopReason: 'refusal' } }]);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const sse = await ask();
    err.mockRestore();
    expect(sse).toContain('event: error');
    expect(sse).toContain('refusal');
    expect(sse).not.toContain('event: done');
    expect(generateFollowups).not.toHaveBeenCalled();
  });
});
