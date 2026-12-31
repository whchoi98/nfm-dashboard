/**
 * Client-side SSE-over-POST reader for /api/ai and /api/diagnose.
 * EventSource cannot send a POST body, so we fetch + read the stream manually.
 * Event contract (see /api/ai, /api/diagnose):
 * `event: status|decision|figures|tools_ready|tool_end|chunk|followups|done|error`.
 */
import type { AnswerForm, Decision, FiguresEvent } from './chat/types';

/** `call` numbers the tool calls of an answer: several can be under way at the same time. */
export interface SseStatus { stage: string; call?: number; message?: string }
export interface SseChunk { delta: string }
/** `cached`: the list was kept from an earlier question, the gateway was not asked. */
export interface SseToolsReady { count: number; ms: number; cached: boolean }
/** `delivered` is false when the call did not get through the gateway, so nothing is known about the tool. */
export interface SseToolEnd { name: string; call: number; ok: boolean; delivered: boolean; ms: number }
export interface SseDone {
  content: string;
  usedTools?: string[];
  elapsedMs: number;
  model: string;
  /** Missing from /api/diagnose. */
  form?: AnswerForm;
  regenerate?: boolean;
  followups?: string[];
}
export interface SseError { message: string }

export interface SseHandlers {
  onStatus?: (s: SseStatus) => void;
  onDecision?: (d: Decision) => void;
  onFigures?: (e: FiguresEvent) => void;
  onToolsReady?: (e: SseToolsReady) => void;
  onToolEnd?: (e: SseToolEnd) => void;
  onChunk?: (c: SseChunk) => void;
  onFollowups?: (questions: string[]) => void;
  onDone?: (d: SseDone) => void;
  onError?: (e: SseError) => void;
}

export interface SseRequest {
  /** Resolves when the stream ends (done, error or abort) — never rejects. */
  done: Promise<void>;
  /** Cancel the in-flight request; no handler is called afterwards. */
  abort: () => void;
}

const STREAM_ENDED = 'stream ended';

/**
 * Map the stable error tokens sendSse emits ('unauthorized', 'HTTP <n>',
 * 'stream ended' for an answer that was cut off, or a raw fetch/server message) to a translation
 * key. Every SSE surface (chat, diagnose) localizes through this so the tokens never leak into the UI.
 */
export function sseErrorKey(message: string): 'chat.errAuth' | 'chat.errGeneric' {
  return message === 'unauthorized' ? 'chat.errAuth' : 'chat.errGeneric';
}

/**
 * Parse one `event:`/`data:` frame and dispatch it to the matching handler.
 * Returns whether the frame closes the request (`done` or `error`).
 */
function dispatchFrame(frame: string, handlers: SseHandlers): boolean {
  let event = 'message';
  const dataLines: string[] = [];
  for (const line of frame.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    // comment lines (`:` keepalives) and unknown fields are ignored per SSE spec
  }
  if (dataLines.length === 0) return false;
  let data: unknown;
  try {
    data = JSON.parse(dataLines.join('\n'));
  } catch {
    return false; // malformed frame — skip rather than kill the stream
  }
  switch (event) {
    case 'status': handlers.onStatus?.(data as SseStatus); break;
    case 'decision': handlers.onDecision?.(data as Decision); break;
    case 'figures': handlers.onFigures?.(data as FiguresEvent); break;
    case 'tools_ready': handlers.onToolsReady?.(data as SseToolsReady); break;
    case 'tool_end': handlers.onToolEnd?.(data as SseToolEnd); break;
    case 'chunk': handlers.onChunk?.(data as SseChunk); break;
    case 'followups': {
      const questions = (data as { questions?: unknown }).questions;
      // Tolerate missing/non-array payloads: skip rather than kill the stream.
      if (Array.isArray(questions)) {
        handlers.onFollowups?.(questions.filter((q): q is string => typeof q === 'string'));
      }
      break;
    }
    case 'done': handlers.onDone?.(data as SseDone); return true;
    case 'error': handlers.onError?.(data as SseError); return true;
  }
  return false;
}

/**
 * POST `body` as JSON to `url` and stream the SSE response into `handlers`.
 * Frames are separated by `\n\n`; an incomplete frame is buffered across
 * reads so a frame split between two network chunks is still parsed once.
 */
export function sendSse(url: string, body: unknown, handlers: SseHandlers): SseRequest {
  const controller = new AbortController();

  const done = (async () => {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) {
        // Non-OK responses (e.g. 401 from middleware) carry a JSON body, not
        // an SSE stream — never read them as one. Surface a stable,
        // machine-usable reason; the caller localizes it.
        handlers.onError?.({ message: res.status === 401 ? 'unauthorized' : `HTTP ${res.status}` });
        return;
      }
      if (!res.body) {
        handlers.onError?.({ message: `HTTP ${res.status}` });
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let closed = false;
      try {
        for (;;) {
          if (controller.signal.aborted) break;
          const { value, done: finished } = await reader.read().catch((e: Error) => {
            // The connection broke: for the caller the same as a stream that just ends.
            throw e.name === 'AbortError' ? e : new Error(STREAM_ENDED);
          });
          if (finished) break;
          buffer += decoder.decode(value, { stream: true });
          // Split complete frames off the buffer; the trailing remainder (if
          // any) is an incomplete frame kept for the next read. A handler may
          // call abort() mid-buffer — frames after that must not dispatch.
          let sep: number;
          while (!controller.signal.aborted && (sep = buffer.indexOf('\n\n')) !== -1) {
            const frame = buffer.slice(0, sep);
            buffer = buffer.slice(sep + 2);
            if (frame.trim() && dispatchFrame(frame, handlers)) closed = true;
          }
        }
        if (!controller.signal.aborted && buffer.trim()) {
          if (dispatchFrame(buffer, handlers)) closed = true; // stream ended mid-frame
        }
        // A pod restart or a proxy timeout can end the stream without an event;
        // the caller would otherwise wait for an answer that never comes.
        if (!controller.signal.aborted && !closed) handlers.onError?.({ message: STREAM_ENDED });
      } finally {
        // A throwing handler (or abort mid-read) must not leave the reader
        // locked and the connection lingering — always release it.
        try {
          await reader.cancel();
        } catch {
          /* stream already closed or errored — nothing to release */
        }
      }
    } catch (e) {
      // Caller cancelled — not an error, and no handler may fire after abort().
      if (controller.signal.aborted || (e as Error).name === 'AbortError') return;
      handlers.onError?.({ message: (e as Error).message });
    }
  })();

  return { done, abort: () => controller.abort() };
}
