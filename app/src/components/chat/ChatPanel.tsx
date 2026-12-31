'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, Loader2, RotateCcw, Send, Square, TriangleAlert } from 'lucide-react';
import ChatMessages, { SaveButtons, type ChatMessage } from './ChatMessages';
import { saveChat } from './save-chat';
import { CHAT_FORGET_EVENT } from '@/lib/chat-launcher';
import type { ChatExportFormat } from '@/lib/chat-export';
import { currentView, followingView, type Asked } from '@/lib/chat/current-view';
import { figuresMarkdown, figureView } from '@/lib/chat/figure-text';
import type { AnalysisKind, ChatHint, Figures } from '@/lib/chat/types';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { SecondaryButton } from '@/components/ui/Controls';
import { sendSse, sseErrorKey, type SseRequest } from '@/lib/use-sse';

// History shared across the inline panel, the /chat-popup iframe (same-tab
// sessionStorage) and the window.open popup (gets a copy on open).
const STORAGE_KEY = 'nfm-chat';

// Auto-growing textarea cap: ~5 lines of leading-5 text + vertical padding.
const INPUT_MAX_PX = 120;

const SUGGESTIONS: { key: string; kind: AnalysisKind }[] = [
  { key: 'chat.suggested.1', kind: 'reliability' },
  { key: 'chat.suggested.2', kind: 'cost' },
  { key: 'chat.suggested.3', kind: 'collection' },
  { key: 'chat.suggested.4', kind: 'dns' },
  { key: 'chat.suggested.5', kind: 'latency' },
];

const STAGE_KEYS: Record<string, string> = {
  deciding: 'chat.deciding', figures: 'chat.readingFigures', analyzing: 'chat.analyzing',
};

/** `detail`: the same question again, answered at length and with all tools. */
interface Ask {
  text: string; hint?: ChatHint; detail?: boolean;
  /** Of a question that is asked again. */
  asked?: Asked;
}

/** A question from a page for the input; a new `id` applies it again. */
export interface ChatDraft {
  id: number;
  text: string;
  /** Holds only for this very text. */
  hint?: ChatHint;
  /** Sent at once, unless another text is in the input. */
  send?: boolean;
}

/** Seconds since it was mounted, shown from the third on. */
function Elapsed() {
  const { t } = useLanguage();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.round((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return seconds < 3 ? null : <span className="tabular-nums">{t('chat.elapsed', { s: seconds })}</span>;
}

function loadHistory(): ChatMessage[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Chat UI over /api/ai SSE. Settled messages live in `messages` (persisted to
 * sessionStorage + synced across frames via `storage` events); the in-flight
 * answer streams into `streamText` and is only appended to `messages` when the
 * request finishes (done / stop / error) — so completed bubbles keep stable
 * references and skip re-parsing on every chunk (see ChatMessages).
 */
export default function ChatPanel({
  compact = false,
  draft,
}: {
  compact?: boolean;
  draft?: ChatDraft;
}) {
  const { t, lang } = useLanguage();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState<string | null>(null);
  const [streamFigures, setStreamFigures] = useState<Figures | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [followups, setFollowups] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [draftKept, setDraftKept] = useState(false);

  // Mirrors for values read inside SSE callbacks / compound handlers, where
  // state from the closure could be one render behind.
  const messagesRef = useRef<ChatMessage[]>([]);
  const streamingRef = useRef(false);
  const streamRef = useRef('');
  const stagesRef = useRef<string[]>([]);
  const figuresRef = useRef<Figures | null>(null);
  const hintRef = useRef<ChatHint | undefined>(undefined);
  const askedRef = useRef<Asked | undefined>(undefined);
  const lastAskRef = useRef<Ask | null>(null);
  const atBottomRef = useRef(true);
  const reqRef = useRef<SseRequest | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const appliedDraftRef = useRef<number | null>(null);
  /** The draft in the input, until the next question. */
  const filledRef = useRef<ChatDraft | null>(null);

  const setHistory = (next: ChatMessage[]) => {
    messagesRef.current = next;
    setMessages(next);
  };

  // Load shared history on mount; follow writes from the other document
  // (iframe ↔ parent share sessionStorage, so `storage` events sync them).
  useEffect(() => {
    setHistory(loadHistory());
    const forget = () => {
      reqRef.current?.abort();
      streamingRef.current = false;
      setStreaming(false);
      setStage(null);
      setStreamText(null);
      setStreamFigures(null);
      setFollowups([]);
      setHistory([]);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setHistory(loadHistory());
      // Everything was cleared: the page around this frame logs out.
      else if (e.key === null) forget();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(CHAT_FORGET_EVENT, forget);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(CHAT_FORGET_EVENT, forget);
      reqRef.current?.abort();
    };
  }, []);

  // Smart autoscroll: follow new content only while the user is at the bottom.
  useEffect(() => {
    if (!atBottomRef.current) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, streamText, streamFigures, stage, followups, errorMsg]);

  const autoGrow = (el: HTMLTextAreaElement) => {
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, INPUT_MAX_PX)}px`;
  };

  useEffect(() => {
    if (!draft || appliedDraftRef.current === draft.id) return;
    const el = inputRef.current;
    const written = el?.value.trim() ?? '';
    const keep = written !== '' && written !== draft.text.trim();
    if (draft.send && el && !streamingRef.current && !keep) {
      // After the effects: under StrictMode they run twice, and what runs in between stops a request.
      const timer = setTimeout(() => {
        appliedDraftRef.current = draft.id;
        send({ text: draft.text, hint: draft.hint });
      });
      return () => clearTimeout(timer);
    }
    // Marked even when skipped, so it is not filled in later.
    appliedDraftRef.current = draft.id;
    if (!el || streamingRef.current) return;
    setDraftKept(keep);
    if (!keep) {
      // Set on the element as well: the height is measured before the re-render.
      el.value = draft.text;
      setInput(draft.text);
      filledRef.current = draft;
      autoGrow(el);
    }
    el.focus({ preventScroll: true });
  }, [draft]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const near = el.scrollTop + el.clientHeight >= el.scrollHeight - 40;
    atBottomRef.current = near;
    setAtBottom(near);
  };

  const jumpToBottom = () => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    atBottomRef.current = true;
    setAtBottom(true);
  };

  const persist = (msgs: ChatMessage[]) => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(msgs));
    } catch {
      /* storage full/unavailable — chat still works in-memory */
    }
  };

  /** End the in-flight request, optionally appending its settled answer. */
  const settle = (msg: ChatMessage | null) => {
    const next = msg ? [...messagesRef.current, msg] : messagesRef.current;
    setHistory(next);
    streamingRef.current = false;
    setStreaming(false);
    setStage(null);
    setStreamText(null);
    setStreamFigures(null);
    persist(next);
  };

  /** What belongs to the answer in flight besides its text. */
  const extras = () => ({
    stages: stagesRef.current.length ? [...stagesRef.current] : undefined,
    ...(figuresRef.current ? { figures: figuresRef.current, hint: hintRef.current, asked: askedRef.current } : {}),
  });

  /** An answer that ended early, if there is anything of it to keep. */
  const partialAnswer = (how: 'error' | 'stopped'): ChatMessage | null =>
    (streamRef.current || figuresRef.current
      ? { role: 'assistant', content: streamRef.current, [how]: true, ...extras() }
      : null);

  /** The model reads the figures of earlier answers too: "the first one" is a row of them. */
  const forModel = ({ role, content, figures }: ChatMessage) => ({
    role,
    content: figures
      ? [figuresMarkdown(figureView(figures, t, lang, { times: false })), content].filter(Boolean).join('\n\n')
      : content,
  });

  const localizeError = (message: string) => t(sseErrorKey(message));

  const send = ({ text: raw, hint, detail, asked: before }: Ask) => {
    const text = raw.trim();
    if (!text || streamingRef.current) return;
    const page = currentView();
    const asked = before
      ?? { page, view: hint ? { ...page, ...hint.view } : followingView(page, text, messagesRef.current.at(-1)) };
    filledRef.current = null;
    setInput('');
    setDraftKept(false);
    if (inputRef.current) inputRef.current.style.height = '';
    setErrorMsg(null);
    setFollowups([]);
    lastAskRef.current = { text, hint, detail, asked };
    hintRef.current = hint;
    askedRef.current = asked;

    setHistory([...messagesRef.current, { role: 'user', content: text }]);
    streamingRef.current = true;
    setStreaming(true);
    setStage('connecting');
    streamRef.current = '';
    setStreamText('');
    figuresRef.current = null;
    setStreamFigures(null);
    stagesRef.current = [];

    // Failed answers are kept in the UI but excluded from the model context.
    const history = messagesRef.current
      .filter((m) => !m.error)
      .map(forModel);

    reqRef.current = sendSse('/api/ai', { messages: history, lang, view: asked.view,
      ...(hint ? { hint } : {}), ...(detail ? { detail } : {}) }, {
      onStatus: (s) => {
        if (s.stage === 'keepalive') return;
        setStage(s.stage);
        if (!stagesRef.current.includes(s.stage)) stagesRef.current.push(s.stage);
      },
      onDecision: ({ kind, deep }) => {
        if (kind && !hintRef.current) hintRef.current = { kind, deep };
      },
      onFigures: ({ figures }) => {
        figuresRef.current = figures;
        setStreamFigures(figures);
        setStage('thinking');
      },
      onChunk: (c) => {
        setStage(null); // answer text is flowing — drop the thinking/tool badge
        streamRef.current += c.delta;
        setStreamText(streamRef.current);
      },
      onFollowups: (qs) => setFollowups(qs.slice(0, 3)),
      onDone: (d) => {
        if (d.followups?.length) setFollowups(d.followups.slice(0, 3));
        settle({
          role: 'assistant',
          content: d.content,
          usedTools: d.usedTools?.length ? d.usedTools : undefined,
          form: d.form,
          ...extras(),
        });
      },
      onError: (e) => {
        // use-sse surfaces stable tokens ('unauthorized', 'HTTP <n>') —
        // localize here. Keep any partially streamed answer in the list.
        setErrorMsg(localizeError(e.message));
        settle(partialAnswer('error'));
      },
    });
  };

  const sendInput = () => {
    const filled = filledRef.current;
    send({ text: input, hint: filled && filled.text.trim() === input.trim() ? filled.hint : undefined });
  };

  // abort() suppresses all further SSE handlers (incl. onDone), so Stop runs
  // the finish path itself: persist the partial answer and clear the stream.
  const stop = () => {
    reqRef.current?.abort();
    settle(partialAnswer('stopped'));
  };

  // Re-send the last user message, replacing the failed exchange so the
  // retried question doesn't show up twice.
  const retry = () => {
    const ask = lastAskRef.current;
    if (!ask || streamingRef.current) return;
    const next = [...messagesRef.current];
    if (next.length && next[next.length - 1].role === 'assistant' && next[next.length - 1].error) {
      next.pop();
    }
    if (next.length && next[next.length - 1].role === 'user' && next[next.length - 1].content === ask.text) {
      next.pop();
    }
    setHistory(next);
    setErrorMsg(null);
    send(ask);
  };

  const saveAnswer = useCallback(
    (format: ChatExportFormat, index: number) => {
      const all = messagesRef.current;
      const from = all[index - 1]?.role === 'user' ? index - 1 : index;
      saveChat(all.slice(from, index + 1), 'answer', format, { t, lang });
    },
    [t, lang],
  );

  const stageLabel =
    stage === null ? null : stage.startsWith('tool:')
      ? t('chat.tool', { name: stage.slice(5) })
      : t(STAGE_KEYS[stage] ?? 'chat.thinking');

  const last = streaming ? undefined : messages.at(-1);
  const answered = last?.role === 'assistant' && !last.error;
  const showFollowups = answered && followups.length > 0;
  const question = messages.at(-2);
  const detailed: Ask | null = answered && last.hint && last.form && last.form !== 'full' && question?.role === 'user'
    ? { text: question.content, hint: last.hint, detail: true, asked: last.asked }
    : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {messages.length > 0 ? (
        <div
          data-testid="chat-save"
          className={`flex shrink-0 justify-end border-b border-black/5 py-1.5 dark:border-white/10 ${compact ? 'px-3' : 'px-4'}`}
        >
          <SaveButtons
            kind="chat"
            disabled={streaming}
            onSave={(format) => saveChat(messagesRef.current, 'chat', format, { t, lang })}
          />
        </div>
      ) : null}
      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          className={`h-full space-y-3 overflow-y-auto ${compact ? 'p-3' : 'p-4'}`}
        >
          {messages.length === 0 && !streaming ? (
            <div className="flex flex-col items-center gap-4 px-2 pt-8">
              <p className="text-center text-sm text-muted">
                {t('chat.empty')}
              </p>
              <div data-testid="chat-suggestions" className="flex w-full max-w-md flex-col gap-2">
                {SUGGESTIONS.map(({ key, kind }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => send({ text: t(key), hint: { kind } })}
                    className="rounded-card border border-black/10 bg-surface px-3.5 py-2.5 text-left text-[13px] leading-snug text-secondary transition-colors hover:border-chartViolet/50 hover:text-ink dark:border-white/10 dark:bg-white/5 dark:hover:border-chartViolet/50 dark:hover:text-white"
                  >
                    {t(key)}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <ChatMessages
            messages={messages}
            streamText={streaming ? streamText : null}
            streamFigures={streamFigures}
            onSave={saveAnswer}
          />

          {stageLabel ? (
            <div className="flex justify-start">
              <span
                data-testid="chat-status"
                className="inline-flex items-center gap-1.5 rounded-full bg-accentBlue px-2.5 py-1 text-xs font-medium text-ink"
              >
                <Loader2 size={12} strokeWidth={1.5} className="animate-spin" aria-hidden />
                {stageLabel}
                <Elapsed />
              </span>
            </div>
          ) : null}

          {errorMsg && !streaming ? (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-card border border-black/10 px-3.5 py-2.5 text-sm dark:border-white/15"
            >
              <TriangleAlert size={16} strokeWidth={1.5} className="shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">{errorMsg}</span>
              <button
                type="button"
                data-testid="chat-retry"
                onClick={retry}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-black/10 px-2.5 py-1 text-xs font-medium text-secondary hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
              >
                <RotateCcw size={12} strokeWidth={1.5} aria-hidden />
                {t('chat.retry')}
              </button>
            </div>
          ) : null}

          {detailed ? (
            <SecondaryButton onClick={() => send(detailed)}>{t('chat.detail')}</SecondaryButton>
          ) : null}

          {showFollowups ? (
            <div
              role="group"
              data-testid="chat-followups"
              aria-label={t('chat.followups')}
              className="flex flex-wrap gap-1.5"
            >
              {followups.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => send({ text: q })}
                  className="rounded-full border border-chartViolet/40 bg-chartViolet/10 px-3 py-1.5 text-left text-xs leading-snug text-secondary transition-colors hover:bg-chartViolet/20 dark:hover:text-white"
                >
                  {q}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {!atBottom ? (
          <button
            type="button"
            data-testid="chat-scroll-bottom"
            onClick={jumpToBottom}
            className="absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-ink shadow-md transition-colors hover:bg-surface dark:border-white/15 dark:bg-ink dark:text-white dark:hover:bg-white/10"
          >
            <ArrowDown size={12} strokeWidth={1.5} aria-hidden />
            {t('chat.scrollToBottom')}
          </button>
        ) : null}
      </div>

      {/* Always mounted, so screen readers announce text added to it. */}
      <div role="status">
        {draftKept ? (
          <p
            className={`border-t border-black/5 pt-2 text-xs text-muted dark:border-white/10 ${compact ? 'px-3' : 'px-4'}`}
          >
            {t('chat.draftKept')}
          </p>
        ) : null}
      </div>

      <form
        className={`flex shrink-0 items-end gap-2 ${draftKept ? '' : 'border-t border-black/5 dark:border-white/10'} ${compact ? 'p-3' : 'p-4'}`}
        onSubmit={(e) => {
          e.preventDefault();
          sendInput();
        }}
      >
        <textarea
          ref={inputRef}
          data-testid="chat-input"
          rows={1}
          value={input}
          disabled={streaming}
          onChange={(e) => {
            setInput(e.target.value);
            if (!e.target.value.trim()) setDraftKept(false);
            autoGrow(e.currentTarget);
          }}
          onKeyDown={(e) => {
            // Enter sends, Shift+Enter inserts a newline; never send while
            // an IME composition (Korean input) is still in progress.
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              sendInput();
            }
          }}
          aria-label={t('chat.placeholder')}
          placeholder={t('chat.placeholder')}
          className="max-h-[120px] min-h-10 min-w-0 flex-1 resize-none rounded-lg border border-black/10 bg-white px-3 py-2.5 text-sm leading-5 text-ink outline-none focus:border-chartViolet disabled:opacity-50 dark:border-white/15 dark:bg-ink dark:text-white"
        />
        {streaming ? (
          <button
            type="button"
            data-testid="chat-stop"
            onClick={stop}
            aria-label={t('chat.stop')}
            title={t('chat.stop')}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-ink text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-ink"
          >
            <Square size={16} strokeWidth={1.5} aria-hidden />
          </button>
        ) : (
          <button
            type="submit"
            data-testid="chat-send"
            disabled={!input.trim()}
            aria-label={t('chat.send')}
            title={t('chat.send')}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-ink text-white transition-opacity hover:opacity-90 disabled:opacity-40 dark:bg-white dark:text-ink"
          >
            <Send size={16} strokeWidth={1.5} aria-hidden />
          </button>
        )}
      </form>
    </div>
  );
}
