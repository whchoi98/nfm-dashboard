import { afterEach, expect, it, vi } from 'vitest';
import { addUsage, noUsage, reportUsage } from './ai-usage';

afterEach(() => vi.restoreAllMocks());

it('adds up the calls of a question; cached tokens count apart from new ones', () => {
  const sum = noUsage();
  addUsage(sum, { inputTokens: 10, outputTokens: 5, totalTokens: 115, cacheWriteInputTokens: 100 });
  addUsage(sum, { inputTokens: 20, outputTokens: 7, totalTokens: 127, cacheReadInputTokens: 100, cacheWriteInputTokens: 0 });
  expect(sum).toEqual({ calls: 2, input: 30, cacheRead: 100, cacheWrite: 100, output: 12 });
});

it('a call without numbers is counted, so that the gap is visible', () => {
  const sum = noUsage();
  addUsage(sum, undefined);
  expect(sum).toEqual({ calls: 1, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
});

it('writes one line per question, and none when the model was not asked', () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  reportUsage('chat', 'm', noUsage(), { form: 'full' });
  expect(log).not.toHaveBeenCalled();
  reportUsage('chat', 'm', { calls: 1, input: 1, cacheRead: 2, cacheWrite: 3, output: 4 }, { form: 'full', tools: 5 });
  expect(log.mock.calls.map(([line]) => JSON.parse(line as string))).toEqual([
    { event: 'ai_usage', source: 'chat', model: 'm', form: 'full', tools: 5, calls: 1, input: 1, cacheRead: 2, cacheWrite: 3, output: 4 }]);
});
