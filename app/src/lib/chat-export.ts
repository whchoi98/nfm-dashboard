// Chat answers as files: pure builders for the Markdown text and the HTML page around it.
import { TOKENS } from './chart-tokens';

export type ChatExportFormat = 'md' | 'html';

export interface ExportedMessage {
  role: 'user' | 'assistant';
  content: string;
  /** The answer broke off (see ChatMessage.error). */
  error?: boolean;
  usedTools?: string[];
}

/** The user's text as a Markdown quote that keeps its line breaks. */
function quote(text: string): string {
  const lines = text.split('\n');
  return lines
    .map((line, i) => (line.trim() ? `> ${line}${i < lines.length - 1 ? '  ' : ''}` : '>'))
    .join('\n');
}

/** Closes a code block that a stopped answer left open; it would swallow everything after it. */
function closeCodeBlock(text: string): string {
  let open = '';
  for (const line of text.split('\n')) {
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!fence) continue;
    if (!open) open = fence[1];
    else if (fence[1].startsWith(open) && !fence[2].trim()) open = '';
  }
  return open ? `${text}\n${open}` : text;
}

/** The messages as one Markdown document. Questions are numbered when there are several. */
export function buildChatMarkdown(
  messages: ExportedMessage[],
  { title, savedAt, t }: { title: string; savedAt: string; t: (key: string) => string },
): string {
  const numbered = messages.filter((m) => m.role === 'user').length > 1;
  const parts = [`# ${title}`, `${t('chat.export.savedAt')}: ${savedAt}`];
  let n = 0;
  for (const m of messages) {
    if (m.role === 'user') n++;
    const heading = t(m.role === 'user' ? 'chat.export.question' : 'chat.export.answer');
    parts.push(`## ${heading}${numbered ? ` ${n}` : ''}`);
    parts.push(m.role === 'user' ? quote(m.content) : closeCodeBlock(m.content));
    if (m.error) parts.push(t('chat.export.partial'));
    if (m.usedTools?.length) {
      parts.push(`${t('chat.usedTools')}: ${m.usedTools.map((name) => `\`${name}\``).join(', ')}`);
    }
  }
  return `${parts.join('\n\n')}\n`;
}

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

const STYLE = `
:root { color-scheme: light dark; --fg: ${TOKENS.ink}; --bg: white; --soft: ${TOKENS.surface}; --line: rgb(28 28 28 / 0.15); }
@media (prefers-color-scheme: dark) {
  :root { --fg: rgb(255 255 255 / 0.92); --bg: ${TOKENS.ink}; --soft: rgb(255 255 255 / 0.06); --line: rgb(255 255 255 / 0.2); }
}
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.7 system-ui, sans-serif; }
main { max-width: 60rem; margin: 0 auto; padding: 2rem 1.25rem; overflow-wrap: anywhere; }
h1 { font-size: 1.5rem; } h2 { font-size: 1.2rem; margin-top: 2rem; } h3 { font-size: 1.05rem; }
blockquote { margin: 0; padding: 0.5rem 1rem; background: var(--soft); border-left: 3px solid ${TOKENS.chartViolet}; }
blockquote p { margin: 0.25rem 0; }
table { display: block; overflow-x: auto; border-collapse: collapse; font-size: 0.9em; }
th, td { border: 1px solid var(--line); padding: 0.4rem 0.65rem; text-align: left; vertical-align: top; }
th, pre, :not(pre) > code { background: var(--soft); }
code { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 0.9em; }
:not(pre) > code { padding: 0.1rem 0.35rem; border-radius: 0.25rem; }
pre { padding: 0.85rem 1rem; border: 1px solid var(--line); border-radius: 0.5rem; overflow-x: auto; }
@media print { pre, table { overflow: visible; } pre { white-space: pre-wrap; } }
`;

/** A page that works offline. Its policy blocks scripts and requests, e.g. an image an answer links to. */
export function buildChatHtml({ lang, title, body }: { lang: string; title: string; body: string }): string {
  const safeTitle = title.replace(/[&<>"]/g, (c) => HTML_ESCAPES[c]);
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${safeTitle}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
}

/** nfm-answer-20261230-2155.md, in the reader's local time. */
export function chatFileName(kind: 'chat' | 'answer', format: ChatExportFormat, at: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const day = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}`;
  return `nfm-${kind}-${day}-${two(at.getHours())}${two(at.getMinutes())}.${format}`;
}
