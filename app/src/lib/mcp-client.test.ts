// @vitest-environment node
import { afterEach, it, expect, vi } from 'vitest';
import { callTool, toBedrockTools } from './mcp-client';

vi.mock('@aws-sdk/credential-provider-node', () => ({
  defaultProvider: () => async () => ({ accessKeyId: 'test', secretAccessKey: 'test' }),
}));

afterEach(() => vi.unstubAllGlobals());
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
