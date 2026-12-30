'use client';

import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import ReactMarkdown from 'react-markdown';
import { MARKDOWN_PLUGINS } from '@/components/Markdown';
import { buildChatHtml, buildChatMarkdown, chatFileName, exportParts, type ChatExportFormat } from '@/lib/chat-export';
import { downloadText } from '@/lib/csv';
import type { ChatMessage } from './ChatMessages';

type Texts = { title: string; savedAt: string; t: (key: string) => string };

/**
 * The messages as HTML, rendered by the same parser as the chat, so raw HTML in
 * an answer stays text and unsafe links lose their address. Each answer is its
 * own document: an open code block or a link label ends with it. Call it from
 * an event handler (flushSync).
 */
function chatBody(messages: ChatMessage[], { title, savedAt, t }: Texts): string {
  const host = document.createElement('div');
  const root = createRoot(host);
  flushSync(() =>
    root.render(
      <>
        <h1>{title}</h1>
        <p>{`${t('chat.export.savedAt')}: ${savedAt}`}</p>
        {exportParts(messages, t).map(({ role, heading, content, partial, tools }, i) => (
          <section key={i}>
            <h2>{heading}</h2>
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
  { t, lang }: { t: (key: string) => string; lang: string },
): void {
  const at = new Date();
  const title = t(kind === 'chat' ? 'chat.export.chatTitle' : 'chat.export.answerTitle');
  const savedAt = at.toLocaleString(lang, {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  });
  const texts = { title, savedAt, t };
  const name = chatFileName(kind, format, at);
  if (format === 'md') downloadText(name, buildChatMarkdown(messages, texts), 'text/markdown;charset=utf-8');
  else downloadText(name, buildChatHtml({ lang, title, body: chatBody(messages, texts) }), 'text/html;charset=utf-8');
}
