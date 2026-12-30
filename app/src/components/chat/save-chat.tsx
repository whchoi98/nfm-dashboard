'use client';

import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { buildChatHtml, buildChatMarkdown, chatFileName, type ChatExportFormat } from '@/lib/chat-export';
import { downloadText } from '@/lib/csv';
import type { ChatMessage } from './ChatMessages';

/**
 * Markdown as HTML, rendered by the same parser as the chat, so raw HTML in an
 * answer stays text and unsafe links lose their address. Call it from an event
 * handler (flushSync).
 */
function markdownToHtml(markdown: string): string {
  const host = document.createElement('div');
  const root = createRoot(host);
  flushSync(() => root.render(<ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>));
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
  const markdown = buildChatMarkdown(messages, { title, savedAt, t });
  const name = chatFileName(kind, format, at);
  if (format === 'md') downloadText(name, markdown, 'text/markdown;charset=utf-8');
  else downloadText(name, buildChatHtml({ lang, title, body: markdownToHtml(markdown) }), 'text/html;charset=utf-8');
}
