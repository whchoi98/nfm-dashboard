// @vitest-environment node
import { afterEach, it, expect, vi } from 'vitest';
import { callTool, listTools, toBedrockTools } from './mcp-client';

vi.mock('@aws-sdk/credential-provider-node', () => ({
  defaultProvider: () => async () => ({ accessKeyId: 'test', secretAccessKey: 'test' }),
}));

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
it('maps MCP tools to Bedrock toolSpec', () => {
  const out = toBedrockTools([{ name: 'ddb-mcp-target___get_top_talkers',
    description: 'top talkers', inputSchema: { type: 'object', properties: {} } }]);
  expect(out[0].toolSpec.name).toBe('ddb-mcp-target___get_top_talkers');
  expect(out[0].toolSpec.inputSchema.json).toEqual({ type: 'object', properties: {} });
});

type CallCase = [result: object, expected: { text: string; isError: boolean }];
it.each<CallCase>([
  [{ content: [{ type: 'text', text: 'rows' }] }, { text: 'rows', isError: false }],
  [{ content: [{ type: 'text', text: 'denied' }], isError: true }, { text: 'denied', isError: true }],
  [{ isError: true }, { text: '{"isError":true}', isError: true }],
  // Our tool Lambdas report a failure as an HTTP-like object and the gateway keeps isError false.
  ...[400, 500].map((statusCode): CallCase => {
    const text = JSON.stringify({ statusCode, body: '{"error": "no such monitor"}' });
    return [{ content: [{ type: 'text', text }], isError: false }, { text, isError: true }];
  }),
  ...['{"statusCode":200,"body":"[]"}', '{"rows":[{"statusCode":500}]}', '{"statusCode":"500"}', '[500]', 'null',
    'statusCode 500'].map((text): CallCase => [{ content: [{ type: 'text', text }] }, { text, isError: false }]),
])('callTool returns the text and whether the tool reported an error: %j', async (result, expected) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }),
    { headers: { 'content-type': 'application/json' } })));
  expect(await callTool('https://gateway.example/mcp', 'nfm', {})).toEqual(expected);
});

/** A gateway that never answers; the request only ends with its signal. */
const silentGateway = () => vi.stubGlobal('fetch', vi.fn((_url: string, { signal }: RequestInit) =>
  new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason)))));

it.each<[string, number, () => Promise<unknown>, string]>([
  // The Lambdas end after 60 s: their own error comes first.
  ['a tool', 65_000, () => callTool('https://gateway.example/mcp', 'nfm', {}), 'MCP tools/call: no answer within 65 s'],
  ['the list', 10_000, () => listTools('https://silent.example/mcp'), 'MCP tools/list: no answer within 10 s'],
])('gives up %s that does not answer', async (_, limit, call, message) => {
  const timeout = new AbortController();
  const timer = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
  silentGateway();
  const failed = expect(call()).rejects.toThrow(message);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
  timeout.abort(new DOMException('timed out', 'TimeoutError'));
  await failed;
  expect(timer).toHaveBeenCalledExactlyOnceWith(limit);
});

it('ends a call when nobody waits for the answer any more', async () => {
  const stop = new AbortController();
  silentGateway();
  const failed = expect(callTool('https://gateway.example/mcp', 'nfm', {}, stop.signal)).rejects.toThrow('stopped');
  await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
  stop.abort(new Error('stopped'));
  await failed;
});
