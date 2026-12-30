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

it.each([
  [{ content: [{ type: 'text', text: 'rows' }] }, { text: 'rows', isError: false }],
  [{ content: [{ type: 'text', text: 'denied' }], isError: true }, { text: 'denied', isError: true }],
  [{ isError: true }, { text: '{"isError":true}', isError: true }],
])('callTool returns the text and whether the tool reported an error: %j', async (result, expected) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }),
    { headers: { 'content-type': 'application/json' } })));
  expect(await callTool('https://gateway.example/mcp', 'nfm', {})).toEqual(expected);
});
