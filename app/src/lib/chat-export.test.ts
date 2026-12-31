import { describe, expect, it } from 'vitest';
import { buildChatHtml, buildChatMarkdown, chatFileName } from './chat-export';
import ko from './i18n/translations/ko.json';

const t = (key: string) => (ko as Record<string, string>)[key] ?? key;
const base = { title: 'T', savedAt: '2026-12-30 21:55', t, lang: 'ko' as const };

describe('buildChatMarkdown', () => {
  it('writes the title, the time, the question as a quote and the answer as it is', () => {
    const md = buildChatMarkdown(
      [
        { role: 'user', content: 'Which pod is slow?' },
        { role: 'assistant', content: '| a | b |\n|---|---|\n| 1 | 2 |', usedTools: ['get_flows', 'get_pods'] },
      ],
      base,
    );
    expect(md).toBe(
      [
        '# T',
        '',
        `${ko['chat.export.savedAt']}: 2026-12-30 21:55`,
        '',
        `## ${ko['chat.export.question']}`,
        '',
        '> Which pod is slow?',
        '',
        `## ${ko['chat.export.answer']}`,
        '',
        '| a | b |\n|---|---|\n| 1 | 2 |',
        '',
        `${ko['chat.usedTools']}: \`get_flows\`, \`get_pods\``,
        '',
      ].join('\n'),
    );
  });

  it('numbers the exchanges when there is more than one question', () => {
    const md = buildChatMarkdown(
      [
        { role: 'user', content: 'q1' },
        { role: 'assistant', content: 'a1' },
        { role: 'user', content: 'q2' },
        { role: 'assistant', content: 'a2' },
      ],
      base,
    );
    expect(md.match(/^## .+$/gm)).toEqual([
      `## ${ko['chat.export.question']} 1`,
      `## ${ko['chat.export.answer']} 1`,
      `## ${ko['chat.export.question']} 2`,
      `## ${ko['chat.export.answer']} 2`,
    ]);
  });

  it('says when an answer is incomplete', () => {
    const md = buildChatMarkdown([{ role: 'assistant', content: 'half', error: true }], base);
    expect(md).toContain(ko['chat.export.partial']);
  });

  it('writes a question that Markdown would change as a code block', () => {
    const md = buildChatMarkdown([{ role: 'user', content: 'a ```` b\n# c' }], base);
    expect(md).toContain('\n\n`````text\na ```` b\n# c\n`````\n');
  });

  it('closes a code block that a stopped answer left open, so the next part is not code', () => {
    const md = buildChatMarkdown(
      [
        { role: 'assistant', content: 'x\n```bash\nkubectl get' },
        { role: 'user', content: 'next' },
      ],
      base,
    );
    expect(md).toContain('kubectl get\n```\n');
    const closed = buildChatMarkdown([{ role: 'assistant', content: '~~~~\n```\n~~~~\nend' }], base);
    expect(closed.trimEnd().endsWith('end')).toBe(true);
  });
});

describe('buildChatHtml', () => {
  it('is a complete page that loads nothing from outside', () => {
    const html = buildChatHtml({ lang: 'ko', title: 'a <b> & "c"', body: '<p>hi</p>' });
    expect(html.startsWith('<!doctype html>\n<html lang="ko">')).toBe(true);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('<title>a &lt;b&gt; &amp; &quot;c&quot;</title>');
    expect(html).toContain('<p>hi</p>');
    expect(html).toContain("default-src 'none'; style-src 'unsafe-inline'");
    expect(html).toContain('prefers-color-scheme: dark');
    expect(html).not.toMatch(/https?:\/\//);
  });
});

it('chatFileName has the local date and time and no character a file system refuses', () => {
  const at = new Date(2026, 11, 3, 9, 5);
  expect(chatFileName('answer', 'md', at)).toBe('nfm-answer-20261203-0905.md');
  expect(chatFileName('chat', 'html', at)).toBe('nfm-chat-20261203-0905.html');
});
