'use client';

import { memo } from 'react';
import { Download, Loader2, TriangleAlert } from 'lucide-react';
import Markdown from '@/components/Markdown';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { AnswerForm, ChatHint, Figures } from '@/lib/chat/types';
import type { Asked } from '@/lib/chat/current-view';
import type { ChatExportFormat } from '@/lib/chat-export';
import ChatFigures from './ChatFigures';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  /** The request behind this answer failed (partial/absent content). */
  error?: boolean;
  /** The user stopped this answer, so it is incomplete. */
  stopped?: boolean;
  /** Tool names reported by the `done` event (assistant answers only). */
  usedTools?: string[];
  /** Agent stages seen while this answer streamed (`status` events). */
  stages?: string[];
  /** Computed by the dashboard and shown above the text. */
  figures?: Figures;
  form?: AnswerForm;
  /** The kind of the question and its filters, to ask it again in detail. */
  hint?: ChatHint;
  asked?: Asked;
}

const ASSISTANT_BUBBLE =
  'mr-6 max-w-[95%] rounded-card rounded-bl-md border border-black/5 bg-surface px-3.5 py-2.5 text-ink dark:border-white/10 dark:bg-white/5 dark:text-white';

const FORMATS: { format: ChatExportFormat; label: string }[] = [
  { format: 'md', label: 'MD' },
  { format: 'html', label: 'HTML' },
];

/** "Save as MD / HTML" for one answer or the whole chat. */
export function SaveButtons({
  kind,
  disabled,
  onSave,
}: {
  kind: 'chat' | 'answer';
  disabled?: boolean;
  onSave: (format: ChatExportFormat) => void;
}) {
  const { t } = useLanguage();
  return (
    <div className="flex items-center gap-1 text-xs text-muted">
      <Download size={12} strokeWidth={1.5} aria-hidden />
      <span className="mr-0.5">{t(kind === 'chat' ? 'chat.export.saveChat' : 'chat.export.saveAnswer')}</span>
      {FORMATS.map(({ format, label }) => {
        const name = t(kind === 'chat' ? 'chat.export.chatAs' : 'chat.export.answerAs', { format: label });
        return (
          <button
            key={format}
            type="button"
            disabled={disabled}
            onClick={() => onSave(format)}
            aria-label={name}
            title={name}
            className="rounded-md bg-ink/[.06] px-1.5 py-0.5 font-medium transition-colors hover:bg-ink/10 hover:text-ink disabled:opacity-40 dark:bg-white/10 dark:hover:bg-white/20 dark:hover:text-white"
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * One settled bubble. Memoized so streaming chunks (which re-render the list)
 * never re-render completed messages: settled entries keep the same object
 * reference between renders, so both this memo and the inner <Markdown> memo
 * (string children) stay effective while only the live bubble updates.
 */
const Bubble = memo(function Bubble({
  m,
  index,
  onSave,
}: {
  m: ChatMessage;
  index: number;
  onSave: (format: ChatExportFormat, index: number) => void;
}) {
  const { t } = useLanguage();
  if (m.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="ml-10 max-w-[85%] whitespace-pre-wrap rounded-card rounded-br-md border border-chartViolet/20 bg-accentLav px-3.5 py-2.5 text-sm text-ink">
          {m.content}
        </div>
      </div>
    );
  }
  // An answer from the figures alone used no tools.
  const hasTrace = (m.usedTools?.length ?? 0) > 0 || (!m.figures && (m.stages?.length ?? 0) > 0);
  return (
    <div className="flex justify-start">
      <div data-testid="chat-assistant-msg" className={ASSISTANT_BUBBLE}>
        {m.figures ? <ChatFigures figures={m.figures} /> : null}
        <Markdown>{m.content}</Markdown>
        {m.error || m.stopped ? (
          <p className="mt-2 flex items-start gap-1.5 text-xs text-secondary">
            <TriangleAlert size={14} strokeWidth={1.5} className="mt-px shrink-0" aria-hidden />
            {t('chat.export.partial')}
          </p>
        ) : null}
        {hasTrace ? (
          <details
            data-testid="chat-usedtools"
            className="mt-2 border-t border-black/5 pt-1.5 dark:border-white/10"
          >
            <summary className="cursor-pointer select-none text-xs font-medium text-muted">
              {t('chat.usedTools')}
              {m.usedTools?.length ? ` (${m.usedTools.length})` : ''}
            </summary>
            {m.usedTools?.length ? (
              <div className="mt-1.5 flex flex-wrap items-center gap-1 font-mono text-xs text-muted">
                {/* The server dedupes, but history persisted before that (or
                    any non-unique input) must never produce duplicate keys. */}
                {m.usedTools.map((tool, i) => (
                  <span
                    key={`${tool}-${i}`}
                    className="rounded-full bg-black/5 px-2 py-0.5 dark:bg-white/10"
                  >
                    {tool}
                  </span>
                ))}
              </div>
            ) : null}
            {m.stages?.length ? (
              <p className="mt-1 font-mono text-xs text-muted">
                {m.stages.join(', ')}
              </p>
            ) : null}
          </details>
        ) : null}
        <div className="mt-2">
          <SaveButtons kind="answer" onSave={(format) => onSave(format, index)} />
        </div>
      </div>
    </div>
  );
});

/**
 * Message list: settled bubbles + one optional live streaming bubble.
 * `streamText` is non-null while a request is in flight; it re-renders on
 * every chunk while the settled <Bubble>s above it are skipped by memo.
 */
export default function ChatMessages({
  messages,
  streamText,
  streamFigures,
  onSave,
}: {
  messages: ChatMessage[];
  streamText: string | null;
  streamFigures: Figures | null;
  /** Save the answer at `index`. Keep it stable, or every bubble renders again. */
  onSave: (format: ChatExportFormat, index: number) => void;
}) {
  return (
    <div data-testid="chat-messages" aria-live="polite" className="space-y-3">
      {messages.map((m, i) => (
        <Bubble key={i} m={m} index={i} onSave={onSave} />
      ))}
      {streamText !== null ? (
        <div className="flex justify-start">
          <div data-testid="chat-assistant-msg" className={ASSISTANT_BUBBLE}>
            {streamFigures ? <ChatFigures figures={streamFigures} /> : null}
            {streamText ? (
              <Markdown>{streamText}</Markdown>
            ) : (
              <Loader2 size={16} strokeWidth={1.5} className="animate-spin text-muted" aria-hidden />
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
