'use client';

import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import ReactMarkdown from 'react-markdown';
import { MARKDOWN_PLUGINS } from '@/components/Markdown';
import { buildChatHtml, buildChatMarkdown, chatFileName, exportParts, type ChatExportFormat } from '@/lib/chat-export';
import { downloadText } from '@/lib/csv';
import { formatDateTime } from '@/lib/format';
import type { FigureView } from '@/lib/chat/figure-text';
import type { Lang } from '@/lib/i18n/lang';
import type { T } from '@/lib/i18n/translate';
import type { ChatMessage } from './ChatMessages';

type Texts = { title: string; savedAt: string; t: T; lang: Lang };

/** Without the link of the chat: the file is read away from the dashboard. */
function SavedFigures({ caption, facts, tables, notes, empty }: FigureView) {
  const align = (numeric: boolean) => (numeric ? 'number' : undefined);
  return (
    <>
      <p>{caption}</p>
      {facts.length ? <ul>{facts.map(({ label, text }) => <li key={label}>{`${label}: ${text}`}</li>)}</ul> : null}
      {tables.map(({ title, columns, rows, more }) => (
        <div key={title}>
          <table>
            <caption>{title}</caption>
            <thead><tr>{columns.map((c) => <th key={c.label} className={align(c.numeric)}>{c.label}</th>)}</tr></thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>{row.map((text, j) => <td key={j} className={align(columns[j].numeric)}>{text}</td>)}</tr>
              ))}
            </tbody>
          </table>
          {rows.length ? null : <p>{empty}</p>}
          {more ? <p>{more}</p> : null}
        </div>
      ))}
      {notes.map((note) => <p key={note}>{note}</p>)}
    </>
  );
}

/**
 * The messages as HTML, rendered by the same parser as the chat, so raw HTML in
 * an answer stays text and unsafe links lose their address. Each answer is its
 * own document: an open code block or a link label ends with it. Call it from
 * an event handler (flushSync).
 */
function chatBody(messages: ChatMessage[], { title, savedAt, t, lang }: Texts): string {
  const host = document.createElement('div');
  const root = createRoot(host);
  flushSync(() =>
    root.render(
      <>
        <h1>{title}</h1>
        <p>{`${t('chat.export.savedAt')}: ${savedAt}`}</p>
        {exportParts(messages, t, lang).map(({ role, heading, content, partial, tools, figures }, i) => (
          <section key={i}>
            <h2>{heading}</h2>
            {figures ? <SavedFigures {...figures} /> : null}
            {role === 'user' ? (
              <blockquote className="question">{content}</blockquote>
            ) : (
              <ReactMarkdown remarkPlugins={MARKDOWN_PLUGINS} remarkRehypeOptions={{ clobberPrefix: `m${i}-` }}>
                {content}
              </ReactMarkdown>
            )}
            {partial ? <p>{t('chat.export.partial')}</p> : null}
            {tools.length ? (
              <p>
                {`${t('chat.usedTools')}: `}
                <code>{tools.join(', ')}</code>
              </p>
            ) : null}
          </section>
        ))}
      </>,
    ),
  );
  const html = host.innerHTML;
  root.unmount();
  return html;
}

/** Downloads the messages as one file: a single answer with its question, or the whole chat. */
export function saveChat(
  messages: ChatMessage[],
  kind: 'chat' | 'answer',
  format: ChatExportFormat,
  { t, lang }: { t: T; lang: Lang },
): void {
  const at = new Date();
  const title = t(kind === 'chat' ? 'chat.export.chatTitle' : 'chat.export.answerTitle');
  const savedAt = formatDateTime(at.getTime(), lang, { zone: true });
  const texts = { title, savedAt, t, lang };
  const name = chatFileName(kind, format, at);
  if (format === 'md') downloadText(name, buildChatMarkdown(messages, texts), 'text/markdown;charset=utf-8');
  else downloadText(name, buildChatHtml({ lang, title, body: chatBody(messages, texts) }), 'text/html;charset=utf-8');
}
