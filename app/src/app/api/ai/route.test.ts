// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { sendConverseStream } from '@/lib/bedrock';
import { callTool } from '@/lib/mcp-client';
import { generateFollowups } from '@/lib/followups';
import { POST } from './route';

vi.mock('@/lib/bedrock', () => ({ MODEL_ID: 'test-model', sendConverseStream: vi.fn() }));
vi.mock('@/lib/ssm', () => ({ getParam: vi.fn(async () => 'https://gateway.example') }));
vi.mock('@/lib/followups', () => ({ generateFollowups: vi.fn(async () => []) }));
vi.mock('@/lib/mcp-client', () => ({
  listTools: vi.fn(async () => []),
  toBedrockTools: () => [{ toolSpec: { name: 'nfm', description: 'd', inputSchema: { json: {} } } }],
  callTool: vi.fn(async () => 'tool output'),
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

const delta = (contentBlockIndex: number, d: unknown) => ({ contentBlockDelta: { contentBlockIndex, delta: d } });

describe('POST /api/ai', () => {
  beforeEach(() => { vi.clearAllMocks(); });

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
    expect(requests[1].messages!.slice(1)).toEqual([
      { role: 'assistant', content: [
        { reasoningContent: { reasoningText: { text: 'thinking', signature: 'sig-0' } } },
        { reasoningContent: { redactedContent: redacted } },
        { text: 'Checking. ' },
        { reasoningContent: { reasoningText: { text: '', signature: 'sig-3' } } },
        { toolUse: { toolUseId: 't1', name: 'nfm', input: { a: 1 } } },
      ] },
      { role: 'user', content: [{ toolResult: { toolUseId: 't1', content: [{ text: 'tool output' }] } }] },
    ]);
    expect(callTool).toHaveBeenCalledWith('https://gateway.example', 'nfm', { a: 1 });
    // Reasoning never reaches the answer text.
    expect(sse).toContain('"content":"Checking. Answer."');
    expect(sse).not.toContain('think');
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
