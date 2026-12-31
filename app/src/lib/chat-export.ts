// Chat answers as files: pure builders for the Markdown text and the HTML page around it.
import { TOKENS } from './chart-tokens';
import { escapeMarkdown, figuresMarkdown, figureView, type FigureView } from './chat/figure-text';
import type { Figures } from './chat/types';
import type { Lang } from './i18n/lang';
import type { T } from './i18n/translate';

export type ChatExportFormat = 'md' | 'html';

export interface ExportedMessage {
  role: 'user' | 'assistant';
  content: string;
  /** The answer broke off (see ChatMessage). */
  error?: boolean;
  stopped?: boolean;
  usedTools?: string[];
  figures?: Figures;
}

export interface ExportedPart {
  role: ExportedMessage['role'];
  heading: string;
  content: string;
  partial: boolean;
  tools: string[];
  figures: FigureView | null;
}

/** What both formats show per message. Questions are numbered when there are several. */
export function exportParts(messages: ExportedMessage[], t: T, lang: Lang): ExportedPart[] {
  const numbered = messages.filter((m) => m.role === 'user').length > 1;
  let n = 0;
  return messages.map((m) => {
    if (m.role === 'user') n++;
    const name = t(m.role === 'user' ? 'chat.export.question' : 'chat.export.answer');
    return {
      role: m.role,
      heading: numbered ? `${name} ${n}` : name,
      content: m.content,
      partial: !!(m.error || m.stopped),
      tools: m.usedTools ?? [],
      figures: m.figures ? figureView(m.figures, t, lang) : null,
    };
  });
}

/** Text that a Markdown viewer could change: more than one line, or a character with a meaning. */
const NOT_PLAIN = /[\\`*_~[\]<>|&\n]|^\s|^[-+=#]|^\d+[.)]/;

/** The user's text, which is not Markdown: a quote if it is plain, else a code block. */
function literal(text: string): string {
  if (!NOT_PLAIN.test(text)) return `> ${text}`;
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}

/** Closes a code block that a stopped answer left open; it would swallow everything after it. */
function closeCodeBlock(text: string): string {
  let open: { indent: string; marker: string } | null = null;
  for (const line of text.split('\n')) {
    // A block may start behind a list marker: "1. ```bash".
    const fence = /^((?: |[-*+] |\d+[.)] )*)(`{3,}|~{3,})(.*)$/.exec(line);
    if (!fence) continue;
    const [, before, marker, rest] = fence;
    if (open) {
      const closes = !before.trim() && before.length <= open.indent.length + 3;
      if (closes && marker.startsWith(open.marker) && !rest.trim()) open = null;
    } else if (marker[0] === '~' || !rest.includes('`')) {
      // ```like this``` on one line is inline code.
      open = { indent: before.replace(/\S/g, ' '), marker };
    }
  }
  // The same indent, so that a block inside a list is closed inside the list.
  return open ? `${text}\n${open.indent}${open.marker}` : text;
}

/** The messages as one Markdown document. */
export function buildChatMarkdown(
  messages: ExportedMessage[],
  { title, savedAt, t, lang }: { title: string; savedAt: string; t: T; lang: Lang },
): string {
  const blocks = [`# ${title}`, `${t('chat.export.savedAt')}: ${savedAt}`];
  for (const { role, heading, content, partial, tools, figures } of exportParts(messages, t, lang)) {
    blocks.push(`## ${heading}`);
    if (figures) blocks.push(figuresMarkdown(figures, escapeMarkdown));
    if (content) blocks.push(role === 'user' ? literal(content) : closeCodeBlock(content));
    if (partial) blocks.push(t('chat.export.partial'));
    if (tools.length) blocks.push(`${t('chat.usedTools')}: ${tools.map((name) => `\`${name}\``).join(', ')}`);
  }
  return `${blocks.join('\n\n')}\n`;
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
blockquote.question { white-space: pre-wrap; }
table { display: block; overflow-x: auto; border-collapse: collapse; font-size: 0.9em; margin: 1rem 0; }
th, td { border: 1px solid var(--line); padding: 0.4rem 0.65rem; text-align: left; vertical-align: top; }
caption { text-align: left; font-weight: 600; padding-bottom: 0.35rem; } .number { text-align: right; }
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
