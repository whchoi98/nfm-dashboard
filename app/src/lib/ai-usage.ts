// What the answers of the model cost in tokens: one log line per question. The price is not here,
// it changes without a release (query in docs/runbooks/ai-usage.md).
import type { TokenUsage } from '@aws-sdk/client-bedrock-runtime';

/** `input`: neither read from the cache nor written to it. The whole prompt is input + cacheRead + cacheWrite. */
export interface AiUsage { calls: number; input: number; cacheRead: number; cacheWrite: number; output: number }

export const noUsage = (): AiUsage => ({ calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 });

export function addUsage(sum: AiUsage, usage: TokenUsage | undefined): void {
  sum.calls += 1;
  sum.input += usage?.inputTokens ?? 0;
  sum.cacheRead += usage?.cacheReadInputTokens ?? 0;
  sum.cacheWrite += usage?.cacheWriteInputTokens ?? 0;
  sum.output += usage?.outputTokens ?? 0;
}

/** `more` never holds the question or the answer. */
export function reportUsage(source: 'chat' | 'diagnose' | 'incident', model: string, sum: AiUsage, more: Record<string, string | number | null> = {}): void {
  if (sum.calls) console.log(JSON.stringify({ event: 'ai_usage', source, model, ...more, ...sum }));
}
