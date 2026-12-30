import { cleanup, render } from '@testing-library/react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadText } from '@/lib/csv';
import ko from '@/lib/i18n/translations/ko.json';
import type { ChatMessage } from './ChatMessages';
import { saveChat } from './save-chat';

vi.mock('@/lib/csv', () => ({ downloadText: vi.fn() }));

const t = (key: string) => (ko as Record<string, string>)[key] ?? key;
const saved = vi.mocked(downloadText);
beforeEach(() => saved.mockClear());
afterEach(cleanup);

function save(messages: ChatMessage[], format: 'md' | 'html') {
  saveChat(messages, 'chat', format, { t, lang: 'ko' });
  return saved.mock.calls[0][1];
}
const page = (messages: ChatMessage[]) => new DOMParser().parseFromString(save(messages, 'html'), 'text/html');
/** The saved .md file as another Markdown viewer shows it. */
const viewed = (messages: ChatMessage[]) =>
  render(<ReactMarkdown remarkPlugins={[remarkGfm]}>{save(messages, 'md')}</ReactMarkdown>).container;
const headings = (root: ParentNode) => [...root.querySelectorAll('h2')].map((h) => h.textContent);

const QUESTIONS = [
  '재전송이 가장 많은 네임스페이스는?',
  '지난 1~2시간과 3~4시간을 비교해줘',
  '10.0.*, 10.1.* 대역의 __init__ 컨테이너',
  '# 제목이 아닌 줄\n- 목록이 아닌 줄\n\n[1]: http://a',
  'spec:\n  replicas: 2\n    <b>x</b> &amp; `y`',
  '```bash\nkubectl get pods\n```\n~~~~',
];
const FOUR = [1, 2].flatMap((n) => [`${ko['chat.export.question']} ${n}`, `${ko['chat.export.answer']} ${n}`]);

it('says when it was saved in the language of the app, with the time zone', () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 30, 15, 45) });
  try {
    for (const [lang, day] of [['ko', '2026. 12. 30. 15:45 '], ['en', 'Dec 30, 2026, 15:45 ']] as const) {
      saved.mockClear();
      saveChat([{ role: 'user', content: 'q' }], 'chat', 'md', { t, lang });
      expect(saved.mock.calls[0][1]).toContain(day);
    }
  } finally {
    vi.useRealTimers();
  }
});

describe.each(QUESTIONS)('the question %j', (question) => {
  const messages: ChatMessage[] = [
    { role: 'user', content: question },
    { role: 'assistant', content: 'a1' },
    { role: 'user', content: 'q2' },
    { role: 'assistant', content: 'a2' },
  ];

  it('is the same text in the HTML file', () => {
    const doc = page(messages);
    expect(doc.querySelector('blockquote')?.textContent).toBe(question);
    expect(headings(doc)).toEqual(FOUR);
  });

  it('is the same text in the Markdown file', () => {
    const root = viewed(messages);
    expect(root.querySelector('blockquote, pre')?.textContent?.trim()).toBe(question);
    expect(headings(root)).toEqual(FOUR);
  });
});

const ANSWERS = [
  'x\n```bash\nkubectl get',
  '1. Check\n\n   ```bash\n   kubectl get pods',
  '- Check\n  ~~~\n  kubectl get pods',
  '- Check\n  - deeper\n\n    ```bash\n    kubectl get pods',
  'Run this:\n```kubectl get pods```\nThen wait.',
  '~~~~\n```\n~~~~\nend',
  'Run:\n\n1. ```bash\n   kubectl get pods\n   ```\n\nThen wait.',
  '- ```bash\n  kubectl get pods\n  ```\n\nThen wait.',
  '1. x\n   ```bash\n   a\n    ```\n\nend',
];
describe.each(ANSWERS)('the answer %j', (content) => {
  const messages: ChatMessage[] = [
    { role: 'user', content: 'q1' },
    { role: 'assistant', content },
    { role: 'user', content: 'q2' },
    { role: 'assistant', content: 'a2' },
  ];

  it('may stop anywhere in the Markdown file', () => {
    for (let end = 1; end < content.length; end++) {
      const cut = messages.map((m, i) => (i === 1 ? { ...m, content: content.slice(0, end), stopped: true } : m));
      saved.mockClear();
      // A cut can turn the answer's own last line into a heading ("Check\n-").
      const ours = headings(viewed(cut)).filter((h) => FOUR.includes(h!));
      expect(ours, content.slice(0, end)).toEqual(FOUR);
      cleanup();
    }
  });

  it('does not turn the messages after it into code', () => {
    expect(headings(page(messages))).toEqual(FOUR);
    saved.mockClear();
    expect(headings(viewed(messages))).toEqual(FOUR);
  });
});

it('keeps the links of two answers apart in the HTML file', () => {
  const doc = page([
    { role: 'assistant', content: 'see [doc][1]\n\n[1]: https://one.example/' },
    { role: 'assistant', content: 'see [doc][1]\n\n[1]: https://two.example/' },
  ]);
  expect([...doc.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
    'https://one.example/',
    'https://two.example/',
  ]);
});

it('keeps a range such as 1~2 in an answer', () => {
  const doc = page([{ role: 'assistant', content: '1~2시간과 3~4시간, ~~지움~~' }]);
  expect(doc.querySelector('main')?.textContent).toContain('1~2시간과 3~4시간, 지움');
  expect(doc.querySelectorAll('del')).toHaveLength(1);
});

it.each(['error', 'stopped'] as const)('says that the answer is incomplete after "%s"', (flag) => {
  const messages: ChatMessage[] = [{ role: 'assistant', content: 'half', [flag]: true, usedTools: ['get_flows'] }];
  expect(page(messages).querySelector('main')?.textContent).toContain(ko['chat.export.partial']);
  saved.mockClear();
  const text = save(messages, 'md');
  expect(text).toContain(ko['chat.export.partial']);
  expect(text).toContain(`${ko['chat.usedTools']}: \`get_flows\``);
});
