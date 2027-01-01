'use client';
// Sends one prepared question to the AI and records what the server reports about it. The page
// holds the events, so that the drawing can follow them. The answer is not kept anywhere.
import { useEffect, useRef, useState } from 'react';
import { Card, PrimaryButton, SecondaryButton } from '@/components/ui/Controls';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { currentView } from '@/lib/chat/current-view';
import { askState, seconds, toolName, type AskEvent } from '@/lib/system-map/state';
import { sendSse } from '@/lib/use-sse';
import { StateLabel, breakable, textOf } from './segment';

/** Two that need tools, of different targets, and one that the model answers by itself. */
const QUESTION_KEYS = ['retransmissions', 'monitors', 'concept'].map((q) => `system.ask.question.${q}`);

/** The server sends a keepalive every 15 s, so after this long without an event nobody is there any more. */
const SILENCE_MS = 45_000;

type Failure = Extract<AskEvent, { type: 'error' }>['reason'];
// The messages that sendSse makes itself; any other one comes from the server or a request without a response.
const REASONS: Record<string, Failure> = { unauthorized: 'auth', 'stream ended': 'cut' };
const FAILURE_KEYS: Record<Failure, string> = {
  auth: 'chat.errAuth', cut: 'system.ask.cut', server: 'chat.errGeneric',
};

/** Whether the question is over; nothing that is heard later belongs to it. */
const isOver = (last: AskEvent | undefined) =>
  last?.type === 'done' || last?.type === 'error' || last?.type === 'stopped';

/** Unmounting it aborts the question, so the page only hides it while another flow is shown. */
export function AskPanel({ events, onChange }: { events: AskEvent[]; onChange: (events: AskEvent[]) => void }) {
  const { t, lang } = useLanguage();
  const [question, setQuestion] = useState(QUESTION_KEYS[0]);
  const request = useRef<{ abort: () => void; stop: () => void } | null>(null);
  const sendButton = useRef<HTMLButtonElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  useEffect(() => () => request.current?.abort(), []);

  const last = events.at(-1);
  const running = last !== undefined && !isOver(last);

  const send = () => {
    const start = performance.now();
    const at = () => Math.round(performance.now() - start);
    let heard: AskEvent[] = [];
    let silence: ReturnType<typeof setTimeout> | undefined;
    /** Every event starts the waiting for the next one again; `null` is one that is not recorded. */
    const add = (event: AskEvent | null) => {
      if (isOver(heard.at(-1))) return;
      clearTimeout(silence);
      if (event && isOver(event)) {
        // The stop button is about to go and would take the focus with it.
        if (document.activeElement === stopButton.current) sendButton.current?.focus();
      } else {
        silence = setTimeout(() => end({ type: 'error', reason: 'cut', at: at() }), SILENCE_MS);
      }
      if (!event) return;
      heard = [...heard, event];
      onChange(heard);
    };
    add({ type: 'sent', at: 0 });
    const sse = sendSse('/api/ai', { messages: [{ role: 'user', content: t(question) }], lang, view: { ...currentView(), cluster: 'all' } }, {
      onStatus: ({ stage, call }) => add({ type: 'status', stage, call, at: at() }),
      onDecision: (decision) => add({ type: 'decision', decision, at: at() }),
      onFigures: ({ state, figures, ms }) =>
        add({ type: 'figures', state, sources: figures?.sources ?? [], ms, at: at() }),
      onToolsReady: (e) => add({ type: 'tools_ready', count: e.count, ms: e.ms, cached: e.cached, at: at() }),
      onToolEnd: (e) => add({ type: 'tool_end', name: e.name, call: e.call, ok: e.ok, delivered: e.delivered, ms: e.ms, at: at() }),
      onChunk: () => add(heard.at(-1)?.type === 'chunk' ? null : { type: 'chunk', at: at() }),
      onFollowups: () => add(null),
      onDone: ({ model, usedTools = [] }) => add({ type: 'done', model, usedTools, at: at() }),
      onError: ({ message }) => add({ type: 'error', reason: REASONS[message] ?? 'server', at: at() }),
    });
    /** Ends the question from this side. */
    const end = (event: AskEvent) => {
      sse.abort();
      add(event);
    };
    request.current = {
      abort: () => {
        clearTimeout(silence);
        sse.abort();
      },
      stop: () => end({ type: 'stopped', at: at() }),
    };
  };

  const message = last === undefined ? 'system.ask.hint'
    : last.type === 'done' ? 'system.ask.done'
    : last.type === 'stopped' ? 'system.ask.stopped'
    : last.type === 'error' ? FAILURE_KEYS[last.reason]
    : 'system.waiting';

  return (
    <Card>
      <fieldset disabled={running} className="mb-3">
        <legend className="mb-1.5 text-xs font-medium text-muted">{t('system.ask.questions')}</legend>
        <div className="flex flex-col gap-x-6 gap-y-2 lg:flex-row lg:flex-wrap">
          {QUESTION_KEYS.map((key) => (
            <label key={key} className="flex items-baseline gap-2 text-sm">
              <input
                type="radio" name="system-ask-question" checked={key === question} onChange={() => setQuestion(key)}
                className="translate-y-0.5 accent-ink dark:accent-white dark:[color-scheme:dark]"
              />
              {t(key)}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <PrimaryButton ref={sendButton} onClick={send} busy={running}>{t('system.ask.send')}</PrimaryButton>
        {running ? (
          <SecondaryButton ref={stopButton} onClick={() => request.current?.stop()}>{t('chat.stop')}</SecondaryButton>
        ) : null}
        <p className="text-sm font-medium">{t('system.ask.cost')}</p>
        <p role="status" className="text-sm">{t(message)}</p>
      </div>
    </Card>
  );
}

/** What happened to the question, in order, and the figures of the finished answer. Nothing before a question. */
export function AskLog({ events }: { events: AskEvent[] }) {
  const { t } = useLanguage();
  const last = events.at(-1);
  if (last === undefined) return null;
  const facts = last.type === 'done' ? [
    [t('system.ask.total'), `${t('system.v.seconds', { s: seconds(last.at) })}, ${t('system.ask.followups')}`],
    [t('system.ask.model'), last.model],
    [t('chat.usedTools'), last.usedTools.map((name) => toolName(name).name).join(', ') || t('system.ask.noTools')],
  ] : [];

  return (
    <Card title={t('system.ask.log')}>
      <div role="log" aria-label={t('system.ask.log')}>
        <ol className="flex flex-col gap-1.5 text-sm tabular-nums">
          {askState(events).log.map(({ at, text, ok, ms }, i) => (
            <li key={i} className="flex items-baseline gap-2 sm:gap-3">
              <span className="w-11 shrink-0 text-right text-muted">
                {t('system.v.seconds', { s: seconds(at) })}
              </span>
              {/* A long tool name keeps its line and the duration goes below it. */}
              <span className="flex min-w-0 flex-1 flex-wrap justify-between gap-x-3">
                <span className="min-w-0 [overflow-wrap:anywhere]">{breakable(textOf(t, text))}</span>
                {ms === null ? null : <span>{t('system.v.ms', { ms })}</span>}
              </span>
              <span className="w-18 shrink-0">
                {ok === null && last.type === 'stopped'
                  ? <span className="text-xs text-muted">{t('system.v.stopped')}</span>
                  : <StateLabel state={ok === null ? 'active' : ok ? 'ok' : 'failed'} />}
              </span>
            </li>
          ))}
        </ol>
      </div>
      {facts.length ? (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 border-t border-black/10 pt-3 text-sm dark:border-white/15">
          {facts.map(([term, text]) => (
            <div key={term} className="contents">
              <dt className="text-muted">{term}</dt>
              <dd className="tabular-nums [overflow-wrap:anywhere]">{breakable(text)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <p className="mt-3 text-xs text-muted">{t('system.ask.log.basis')}</p>
    </Card>
  );
}
