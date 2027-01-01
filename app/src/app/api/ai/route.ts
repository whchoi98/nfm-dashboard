import { NextRequest } from 'next/server';
import type { ContentBlock, Message, Tool, ToolUseBlock } from '@aws-sdk/client-bedrock-runtime';
import { addUsage, noUsage, reportUsage } from '@/lib/ai-usage';
import { sendConverseStream, MODEL_ID } from '@/lib/bedrock';
import { listTools, callTool, toBedrockTools } from '@/lib/mcp-client';
import { generateFollowups } from '@/lib/followups';
import { parseHint, parseView } from '@/lib/chat/types';
import { sseEvent } from '@/lib/sse';
import { getParam } from '@/lib/ssm'; // /nfm-dashboard/gateway-url cached lookup
import { planAnswer } from './plan';
import { clusterForModel, figuresForModel, systemPrompt } from './prompt';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

interface ChatMessage { role: 'user' | 'assistant'; content: string }

/**
 * Follows every tool result. When a request ends with a toolResult, Bedrock
 * holds the answer back until it is complete and then sends all of it at once
 * (Sonnet 5.6 and 5.5, measured 2026-12-30: first text after 8.5 s, or 4 s with
 * this turn). It stays in the history: a reasoning block is only accepted with
 * the conversation it was made in.
 */
const AFTER_TOOLS: Message[] = [
  { role: 'assistant', content: [{ text: 'I have the tool results.' }] },
  { role: 'user', content: [{ text: 'Continue with my question. Call more tools if you need them.' }] },
];

/** Model calls per question, so a model that only calls tools ends. */
const MAX_TURNS = 8;

// The signal of a request ends with it: once the garbage collector has taken the request, an abort of
// the browser does not arrive any more. So each one is held here until its answer is complete.
const answering = new Set<Request>();

export async function POST(req: NextRequest) {
  let body: { messages?: ChatMessage[]; lang?: 'ko' | 'en'; view?: unknown; hint?: unknown; detail?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'invalid JSON body' }, { status: 400 });
  }
  const { messages } = body;
  if (!Array.isArray(messages) || messages.length === 0) {
    return Response.json({ error: 'messages[] required' }, { status: 400 });
  }
  // lang: explicit body field, else Accept-Language, else 'ko'.
  const lang: 'ko' | 'en' = body.lang === 'en' || body.lang === 'ko'
    ? body.lang
    : (req.headers.get('accept-language') ?? '').toLowerCase().startsWith('en') ? 'en' : 'ko';

  // Nobody waits for the answer any more: the request was aborted (Stop, a closed page, a lost
  // connection) or the stream was cancelled. The model or tool call under way ends and nothing new starts.
  const cancelled = new AbortController();
  const stopped = AbortSignal.any([req.signal, cancelled.signal]);

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const send = (e: string, d: unknown) => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(sseEvent(e, d))); } catch { closed = true; }
      };
      const ka = setInterval(() => send('status', { stage: 'keepalive' }), 15000);
      const endKeepalive = () => clearInterval(ka);
      stopped.addEventListener('abort', endKeepalive);
      answering.add(req);
      const t0 = Date.now();
      const usedTools: string[] = [];
      let modelUsed = MODEL_ID;
      const usage = noUsage();
      let ended = 'stopped';
      let kind: string | null = null;
      let form: string | null = null;
      try {
        const question = messages.findLast((m) => m.role === 'user')?.content ?? '';
        const view = parseView(body.view);
        const plan = await planAnswer({ question, view: body.view && typeof body.view === 'object' ? view : null, hint: parseHint(body.hint),
          detail: body.detail === true, send, signal: stopped });
        const { figures } = plan;
        form = plan.form;
        kind = figures?.kind ?? null;
        // Gateway URL fetch + listTools + toBedrockTools together: an SSM or
        // gateway outage degrades to a tool-less answer, never a hard error.
        let gatewayUrl = '';
        let tools: ReturnType<typeof toBedrockTools> = [];
        if (plan.tools) {
          send('status', { stage: 'connecting' });
          const setupStart = Date.now();
          try {
            gatewayUrl = await getParam('/nfm-dashboard/gateway-url');
            const list = await listTools(gatewayUrl, stopped);
            tools = toBedrockTools(list.tools);
            send('tools_ready', { count: tools.length, ms: Date.now() - setupStart, cached: list.cached });
          } catch (e) {
            stopped.throwIfAborted();
            console.error('[api/ai] gateway setup failed — tool-less fallback:', e);
            send('status', { stage: 'fallback' });
          }
        } else send('status', { stage: 'analyzing' });
        const system = [{ text: systemPrompt(lang, { form: plan.form, figures: figures !== null, tools: tools.length > 0, limits: view }) }];
        const convo: Message[] = messages.map((m) => ({
          role: m.role,
          content: [{ text: m.content }],
        }));
        // In the message of the question, so that the conversation only grows.
        const context = figures ? figuresForModel(figures, lang) : clusterForModel(view);
        if (context) convo.at(-1)!.content!.push({ text: context });
        let full = '';
        let stopReason = '';
        // Only with tools is the conversation sent again: each call reads the one before from the cache
        // and leaves itself for the next. Its end is marked twice, since Bedrock looks back only 20 blocks.
        let cacheEnds: number[] = [];
        for (let turn = 1; ; turn++) {
          stopped.throwIfAborted();
          if (tools.length) cacheEnds = [...cacheEnds.slice(-1), convo.length];
          const { response: res, modelId } = await sendConverseStream({
            modelId: modelUsed,
            system,
            messages: convo,
            additionalModelRequestFields: { output_config: { effort: plan.form === 'short' && !plan.tools ? 'low' : 'medium' } },
            // BedrockTool matches the Tool.ToolSpecMember wire shape (plain JSON, no $unknown).
            ...(tools.length ? { toolConfig: { tools: tools as unknown as Tool[] } } : {}),
          }, stopped, cacheEnds);
          modelUsed = modelId; // stick with the fallback once engaged
          // Track tool-use blocks by contentBlockIndex so each delta maps to
          // its block deterministically (a delta arriving without a preceding
          // contentBlockStart must not crash the stream).
          const toolUseByIndex = new Map<number, { toolUseId: string; name: string; input: string }>();
          let lastToolUseIdx = -1;
          // Assistant blocks to echo back with the tool results, by block index.
          // Reasoning blocks go back unmodified (signature included, even when
          // their text is empty) — dropping them loses the model's reasoning.
          const echoByIndex = new Map<number, ContentBlock>();
          stopReason = '';
          let text = '';
          for await (const ev of res.stream!) {
            if (ev.contentBlockStart?.start?.toolUse) {
              const t = ev.contentBlockStart.start.toolUse;
              const idx = ev.contentBlockStart.contentBlockIndex ?? lastToolUseIdx + 1;
              lastToolUseIdx = idx;
              const blk = toolUseByIndex.get(idx) ?? { toolUseId: '', name: '', input: '' };
              blk.toolUseId = t.toolUseId ?? blk.toolUseId;
              blk.name = t.name ?? blk.name;
              toolUseByIndex.set(idx, blk);
            } else if (ev.contentBlockDelta?.delta?.text) {
              const idx = ev.contentBlockDelta.contentBlockIndex ?? 0;
              echoByIndex.set(idx, { text: (echoByIndex.get(idx)?.text ?? '') + ev.contentBlockDelta.delta.text });
              // The text of a new turn is a new paragraph of the answer.
              const delta = (full && !text ? '\n\n' : '') + ev.contentBlockDelta.delta.text;
              text += delta;
              send('chunk', { delta });
            } else if (ev.contentBlockDelta?.delta?.reasoningContent) {
              const idx = ev.contentBlockDelta.contentBlockIndex ?? 0;
              const rd = ev.contentBlockDelta.delta.reasoningContent;
              const prev = echoByIndex.get(idx)?.reasoningContent?.reasoningText;
              echoByIndex.set(idx, { reasoningContent: rd.redactedContent
                ? { redactedContent: rd.redactedContent }
                : { reasoningText: { text: (prev?.text ?? '') + (rd.text ?? ''),
                  signature: rd.signature ?? prev?.signature } } });
            } else if (ev.contentBlockDelta?.delta?.toolUse?.input !== undefined) {
              const idx = ev.contentBlockDelta.contentBlockIndex ?? lastToolUseIdx;
              let blk = toolUseByIndex.get(idx);
              if (!blk) { // delta without a started block — create lazily, never crash
                blk = { toolUseId: '', name: '', input: '' };
                toolUseByIndex.set(idx, blk);
              }
              blk.input += ev.contentBlockDelta.delta.toolUse.input;
            } else if (ev.messageStop) stopReason = ev.messageStop.stopReason ?? '';
            else if (ev.metadata) addUsage(usage, ev.metadata.usage);
          }
          stopped.throwIfAborted(); // an aborted stream may just end, like a complete one
          // Ordered list at messageStop; a lazily-created block that never got
          // an id/name cannot be echoed back to Bedrock, so drop it.
          const toolUses = [...toolUseByIndex.entries()]
            .sort(([a], [b]) => a - b)
            .filter(([, blk]) => blk.toolUseId && blk.name);
          full += text;
          if (stopReason !== 'tool_use') break;
          // The text so far is only "let me check", not an answer to save or build on.
          if (turn === MAX_TURNS) throw new Error(`no final answer after ${MAX_TURNS} model turns`);
          // The tools of one turn do not depend on each other, so they run at the same time. The
          // results stay in the order of the calls, which carry a number for the page.
          const results = await Promise.all(toolUses.map(async ([idx, tu]): Promise<ContentBlock> => {
            stopped.throwIfAborted();
            const call = usedTools.push(tu.name) - 1;
            send('status', { stage: `tool:${tu.name}`, call });
            const toolStart = Date.now();
            let ok = false;
            let delivered = true;
            // Per-tool isolation: parse the input once, reuse it for both the
            // assistant toolUse block and the call; any failure becomes a
            // toolResult error for THIS tool only — never abort the stream.
            let input: Record<string, unknown> = {};
            let out: string | undefined;
            try { input = JSON.parse(tu.input || '{}'); }
            catch (e) { out = `tool error: invalid tool input JSON: ${(e as Error).message}`; }
            // Every toolResult needs a matching toolUse block, even on failure.
            echoByIndex.set(idx, { toolUse: { toolUseId: tu.toolUseId, name: tu.name,
              input: input as ToolUseBlock['input'] } });
            if (out === undefined) {
              // callTool restores the original MCP name if Bedrock's was truncated.
              try {
                const result = await callTool(gatewayUrl, tu.name, input, stopped);
                out = result.text;
                ok = !result.isError;
              }
              catch (e) {
                stopped.throwIfAborted();
                delivered = false;
                out = `tool error: ${(e as Error).message}`;
              }
            }
            send('tool_end', { name: tu.name, call, ok, delivered, ms: Date.now() - toolStart });
            return { toolResult: { toolUseId: tu.toolUseId, content: [{ text: out.slice(0, 40000) }] } };
          }));
          convo.push({ role: 'assistant', content: [...echoByIndex.entries()]
            .sort(([a], [b]) => a - b)
            .map(([, blk]) => blk) });
          convo.push({ role: 'user', content: results }, ...AFTER_TOOLS);
          send('status', { stage: 'analyzing' });
        }
        // Refusal or a turn without text: report it as an error — an empty
        // assistant message in the chat history would make the next request fail.
        if (!full.trim()) throw new Error(`model returned no answer text (stopReason: ${stopReason})`);
        // Follow-up suggestions: only for a non-empty answer, emitted BEFORE
        // done. generateFollowups never throws (any failure → []); the
        // keepalive stays running through this call.
        if (full.trim()) {
          const fu = await generateFollowups(full, question, lang, stopped, (u) => addUsage(usage, u));
          if (fu.length) send('followups', { questions: fu });
        }
        // usedTools answers "WHICH tools were used" — a tool called twice must
        // appear once (duplicates also broke React list keys client-side).
        send('done', { content: full, usedTools: [...new Set(usedTools)],
          elapsedMs: Date.now() - t0, model: modelUsed, form });
        ended = 'done';
      } catch (e) {
        if (stopped.aborted) return; // not an error, and there is nobody to tell
        ended = 'error';
        console.error('[api/ai]', e);
        send('error', { message: (e as Error).message });
      } finally {
        reportUsage('chat', modelUsed, usage, { form, kind, tools: usedTools.length, ended });
        endKeepalive();
        answering.delete(req);
        stopped.removeEventListener('abort', endKeepalive); // it would keep the conversation in memory
        if (!closed) { try { controller.close(); } catch { /* already closed */ } }
      }
    },
    cancel() {
      cancelled.abort();
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive' } });
}
