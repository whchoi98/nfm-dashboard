import {
  BedrockRuntimeClient,
  ConverseCommand,
  ConverseStreamCommand,
  type ConverseCommandInput,
  type ConverseCommandOutput,
  type ConverseStreamCommandInput,
  type ConverseStreamCommandOutput,
} from '@aws-sdk/client-bedrock-runtime';

const REGION = process.env.AWS_REGION ?? 'ap-northeast-2';

export const MODEL_ID = 'global.anthropic.claude-sonnet-5-6';
export const FALLBACK_MODEL_ID = 'global.anthropic.claude-sonnet-5-5';

/** BedrockRuntimeClient singleton (ap-northeast-2). */
export const bedrock = new BedrockRuntimeClient({ region: REGION });

/** Model-unavailable / identifier-validation errors that warrant the fallback model. */
function isModelUnavailable(e: unknown): boolean {
  const err = e as { name?: string; message?: string };
  const name = err?.name ?? '';
  const msg = err?.message ?? '';
  if (name === 'ResourceNotFoundException' || name === 'ModelNotReadyException') return true;
  if (name === 'ValidationException' && /model/i.test(msg)) return true;
  if (name === 'AccessDeniedException' && /model/i.test(msg)) return true;
  return false;
}

type StreamParams = Omit<ConverseStreamCommandInput, 'modelId'> & { modelId?: string };

const CACHE_END = { cachePoint: { type: 'default' as const } };

/**
 * Marks the end of the tools and of the first `end` messages, for each of `ends`: Bedrock keeps what
 * comes before a mark for five minutes, and a request that starts with the same bytes reads it for a
 * fraction of the price. At most three ends, since a request may have four marks.
 */
function withCacheEnds(params: StreamParams, ends: number[]): StreamParams {
  if (!ends.length) return params;
  return {
    ...params,
    messages: params.messages?.map((m, i) => (ends.includes(i + 1) ? { ...m, content: [...(m.content ?? []), CACHE_END] } : m)),
    ...(params.toolConfig ? { toolConfig: { ...params.toolConfig, tools: [...(params.toolConfig.tools ?? []), CACHE_END] } } : {}),
  };
}

/**
 * ConverseStream with MODEL_ID, retrying once with FALLBACK_MODEL_ID when the
 * primary model is unavailable. Returns the response plus the model actually used.
 * `abortSignal` closes the connection to Bedrock, also while the answer is streaming; the stream
 * then breaks or just ends, so check the signal after reading it. `cacheEnds`: see `withCacheEnds`.
 */
export async function sendConverseStream(
  request: StreamParams,
  abortSignal?: AbortSignal,
  cacheEnds: number[] = [],
): Promise<{ response: ConverseStreamCommandOutput; modelId: string }> {
  const params = withCacheEnds(request, cacheEnds);
  const primary = params.modelId ?? MODEL_ID;
  try {
    const response = await bedrock.send(new ConverseStreamCommand({ ...params, modelId: primary }), { abortSignal });
    return { response, modelId: primary };
  } catch (e) {
    if (primary !== FALLBACK_MODEL_ID && isModelUnavailable(e)) {
      console.warn(`[bedrock] model ${primary} unavailable (${(e as Error).message}) — falling back to ${FALLBACK_MODEL_ID}`);
      const response = await bedrock.send(
        new ConverseStreamCommand({ ...params, modelId: FALLBACK_MODEL_ID }),
        { abortSignal },
      );
      return { response, modelId: FALLBACK_MODEL_ID };
    }
    throw e;
  }
}

/**
 * Non-streaming Converse with the same primary→fallback model behavior as
 * sendConverseStream. For short auxiliary generations (e.g. follow-up questions).
 */
export async function converseOnce(
  params: Omit<ConverseCommandInput, 'modelId'> & { modelId?: string },
  abortSignal?: AbortSignal,
): Promise<{ response: ConverseCommandOutput; modelId: string }> {
  const primary = params.modelId ?? MODEL_ID;
  try {
    const response = await bedrock.send(new ConverseCommand({ ...params, modelId: primary }), { abortSignal });
    return { response, modelId: primary };
  } catch (e) {
    if (primary !== FALLBACK_MODEL_ID && isModelUnavailable(e)) {
      console.warn(`[bedrock] model ${primary} unavailable (${(e as Error).message}) — falling back to ${FALLBACK_MODEL_ID}`);
      const response = await bedrock.send(
        new ConverseCommand({ ...params, modelId: FALLBACK_MODEL_ID }),
        { abortSignal },
      );
      return { response, modelId: FALLBACK_MODEL_ID };
    }
    throw e;
  }
}
