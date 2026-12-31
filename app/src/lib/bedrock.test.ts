// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ConverseStreamCommandInput } from '@aws-sdk/client-bedrock-runtime';
import { bedrock, FALLBACK_MODEL_ID, MODEL_ID, sendConverseStream } from './bedrock';

const sent: ConverseStreamCommandInput[] = [];
beforeEach(() => {
  sent.length = 0;
  vi.spyOn(bedrock, 'send').mockImplementation((async (command: { input: ConverseStreamCommandInput }) => { sent.push(command.input); return {}; }) as never);
});
afterEach(() => vi.restoreAllMocks());

const HERE = { cachePoint: { type: 'default' } };
const tool = { toolSpec: { name: 'nfm', description: 'd', inputSchema: { json: {} } } };
const request = () => ({
  system: [{ text: 'rules' }],
  messages: [
    { role: 'user' as const, content: [{ text: 'q' }] },
    { role: 'assistant' as const, content: [{ text: 'checking' }] },
    { role: 'user' as const, content: [{ text: 'results' }, { text: 'go on' }] },
  ],
  toolConfig: { tools: [tool] },
});

it('sends the request as it is without cache ends', async () => {
  await sendConverseStream(request());
  expect(sent).toEqual([{ ...request(), modelId: MODEL_ID }]);
});

it('marks the end of the tools and of the messages that the next request sends again', async () => {
  const params = request();
  await sendConverseStream(params, undefined, [1, 3]);
  expect(sent[0].toolConfig!.tools).toEqual([tool, HERE]);
  expect(sent[0].messages!.map((m) => m.content)).toEqual([
    [{ text: 'q' }, HERE], [{ text: 'checking' }], [{ text: 'results' }, { text: 'go on' }, HERE]]);
  expect(sent[0].system).toEqual([{ text: 'rules' }]);
  // The conversation of the caller only grows; a mark in it would stay there.
  expect(params).toEqual(request());
});

it('asks the fallback model with the same marks', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.mocked(bedrock.send).mockRejectedValueOnce(Object.assign(new Error('gone'), { name: 'ResourceNotFoundException' }) as never);
  await sendConverseStream(request(), undefined, [3]);
  expect(sent[0].modelId).toBe(FALLBACK_MODEL_ID);
  expect(sent[0].messages!.at(-1)!.content!.at(-1)).toEqual(HERE);
});
