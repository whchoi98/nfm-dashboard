// The live AI question: what is sent, how the drawing and the log follow the events, how it ends.
// Only fetch is replaced: the real sendSse reads the streams.
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import { askState, type AskEvent } from '@/lib/system-map/state';
import { AskLog, AskPanel } from './AskPanel';
import { SystemMap } from './SystemMap';

const NFM_TOOL = 'nfm-mcp-target___get_network_health';
const DDB_TOOL = 'ddb-mcp-target___get_top_talkers';

let answer: ReadableStreamDefaultController<Uint8Array>;
let reply: () => Response;
const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => reply());
const changed = vi.fn<(events: AskEvent[]) => void>();

function Harness() {
  const [events, setEvents] = useState<AskEvent[]>([]);
  return (
    <>
      <AskPanel events={events} onChange={(next) => { changed(next); setEvents(next); }} />
      <SystemMap flow="ask" view={askState(events)} step={null} />
      <AskLog events={events} />
    </>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  reply = () => new Response(new ReadableStream<Uint8Array>({ start: (controller) => { answer = controller; } }));
  fetchMock.mockClear();
  changed.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = (lang: 'ko' | 'en' = 'ko') =>
  render(<LanguageProvider initialLang={lang}><Harness /></LanguageProvider>);
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const button = (name = '질문 보내기') => screen.getByRole<HTMLButtonElement>('button', { name });
const press = async (name?: string) => {
  fireEvent.click(button(name));
  await pass();
};
/** The server sends an event `after` ms later. */
const hear = async (after: number, event: string, data: unknown) => {
  await pass(after);
  answer.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
  await pass();
};
const body = (call: number) => JSON.parse(fetchMock.mock.calls[call][1]!.body as string);
const node = (id: string) => screen.getByRole('img').querySelector<SVGGElement>(`[data-node="${id}"]`)!;
const active = () => [...screen.getByRole('img').querySelectorAll('[data-state=active]')].map((n) => n.getAttribute('data-node'));
const log = () => within(screen.getByRole('log')).getAllByRole('listitem').map((row) =>
  [...row.querySelectorAll('span')].filter((s) => !s.querySelector('span')).map((s) => s.textContent));
const status = () => screen.getByRole('status').textContent;

it('질문 보내기 posts one prepared question in the current language and shows the cost note', async () => {
  show();
  expect(screen.getByText('Bedrock 사용 비용이 발생합니다')).toBeTruthy();
  const questions = screen.getAllByRole<HTMLInputElement>('radio');
  expect(questions).toHaveLength(3);
  expect(questions[0].checked).toBe(true);
  fireEvent.click(questions[1]);
  expect(fetchMock).not.toHaveBeenCalled();

  await press();
  const chosen = questions[1].closest('label')!.textContent!;
  expect(chosen).toMatch(/[가-힣]/);
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/ai']);
  expect(body(0)).toEqual({ messages: [{ role: 'user', content: chosen }], lang: 'ko' });
  // One question at a time.
  expect(button().disabled).toBe(true);
  expect(screen.getByRole<HTMLFieldSetElement>('group', { name: '질문 선택' }).disabled).toBe(true);
  fireEvent.click(button());
  await pass(60_000);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  cleanup();

  show('en');
  expect(screen.getByText('This uses Bedrock and has a cost')).toBeTruthy();
  await press('Send question');
  const first = screen.getAllByRole('radio')[0].closest('label')!.textContent!;
  expect(first).not.toMatch(/[가-힣]/);
  expect(body(1)).toEqual({ messages: [{ role: 'user', content: first }], lang: 'en' });
});

it('the map follows the events; the log lists them with their times', async () => {
  show();
  expect(screen.queryByRole('log')).toBeNull();
  await press();
  expect(active()).toEqual(['browser', 'cloudfront', 'alb', 'app']);
  expect(log()).toEqual([['0초', '전송', '진행 중']]);

  await hear(100, 'status', { stage: 'connecting' });
  expect(active()).toEqual(['app', 'gateway']);
  await hear(400, 'tools_ready', { count: 27, ms: 380 });
  expect(active()).toEqual(['app', 'bedrock']);
  await hear(2000, 'status', { stage: `tool:${NFM_TOOL}` });
  expect(active()).toEqual(['gateway', 'toolNfm']);
  expect(node('toolNfm').textContent).toContain('get_network_health');
  await hear(700, 'tool_end', { name: NFM_TOOL, ok: false, ms: 690 });
  expect(node('toolNfm').getAttribute('data-state')).toBe('failed');
  await hear(0, 'status', { stage: `tool:${DDB_TOOL}` });
  await hear(150, 'tool_end', { name: DDB_TOOL, ok: true, ms: 148 });
  await hear(0, 'status', { stage: 'analyzing' });
  expect(active()).toEqual(['app', 'bedrock']);
  await hear(3000, 'chunk', { delta: '가' });
  expect(active()).toEqual(['browser', 'cloudfront', 'alb', 'app', 'bedrock']);
  expect(node('browser').textContent).toContain('첫 글자 6.4초');

  expect(log()).toEqual([
    ['0초', '전송', '정상'],
    ['0.1초', '도구 목록 준비', '380 ms', '정상'],
    ['0.5초', '추론', '정상'],
    ['2.5초', 'get_network_health', '690 ms', '실패'],
    ['3.2초', 'get_top_talkers', '148 ms', '정상'],
    ['3.4초', '추론', '정상'],
    ['6.4초', '답변', '진행 중'],
  ]);
});

it('records chunks that follow each other once', async () => {
  show();
  await press();
  await hear(10, 'chunk', { delta: '가' });
  await hear(10, 'chunk', { delta: '나' });
  await hear(10, 'chunk', { delta: '다' });
  expect(changed.mock.lastCall![0]).toEqual([{ type: 'sent', at: 0 }, { type: 'chunk', at: 10 }]);
});

it('done shows the total time, the model, the tools and that follow-up questions are included in the time', async () => {
  show();
  await press();
  await hear(900, 'chunk', { delta: '가' });
  // The server counts from the arrival of the question; the total is on the clock of the log, from the click.
  await hear(3000, 'done', { content: '가', elapsedMs: 3600, model: 'test-model', usedTools: [NFM_TOOL, DDB_TOOL] });
  answer.close();
  await pass();
  const value = (term: string) => screen.getByText(term, { selector: 'dt' }).nextElementSibling!.textContent;
  expect(value('전체 시간')).toBe('3.9초, 후속 질문을 만드는 시간 포함');
  expect(value('모델')).toBe('test-model');
  expect(value('사용한 도구')).toBe('get_network_health, get_top_talkers');
  expect(node('browser').textContent).toContain('3.9초');
  expect(active()).toEqual([]);
  expect(status()).toContain('답변이 끝났습니다');
  expect(button().disabled).toBe(false);
  cleanup();

  show();
  await press();
  await hear(900, 'done', { content: '가', elapsedMs: 880, model: 'test-model', usedTools: [] });
  expect(value('사용한 도구')).toBe('없음');
});

it('a new question starts with an empty log', async () => {
  show();
  await press();
  await hear(900, 'done', { content: '가', elapsedMs: 880, model: 'test-model', usedTools: [] });
  await pass(5000);
  await press();
  expect(log()).toEqual([['0초', '전송', '진행 중']]);
  expect(screen.queryByText('test-model')).toBeNull();
});

it('a stream that ends without done or error is shown as failed (reason cut)', async () => {
  show();
  await press();
  await hear(100, 'status', { stage: 'connecting' });
  await hear(400, 'tools_ready', { count: 27, ms: 380 });
  answer.close();
  await pass();
  expect(changed.mock.lastCall![0].at(-1)).toMatchObject({ type: 'error', reason: 'cut' });
  expect(active()).toEqual([]);
  expect(node('bedrock').getAttribute('data-state')).toBe('failed');
  expect(log().at(-1)).toEqual(['0.5초', '추론', '실패']);
  expect(status()).toBe('답변이 끝나기 전에 연결이 끊겼습니다.');
  expect(button().disabled).toBe(false);
});

it('a connection that breaks in the middle of the answer has the same reason; without any answer it is a failure', async () => {
  show();
  await press();
  await hear(900, 'chunk', { delta: '가' });
  answer.error(new TypeError('network error'));
  await pass();
  expect(changed.mock.lastCall![0].at(-1)).toMatchObject({ type: 'error', reason: 'cut' });
  expect(status()).toBe('답변이 끝나기 전에 연결이 끊겼습니다.');

  reply = () => { throw new TypeError('Failed to fetch'); };
  await press();
  expect(changed.mock.lastCall![0].at(-1)).toMatchObject({ type: 'error', reason: 'server' });
  expect(status()).toBe('응답을 가져오지 못했습니다. 잠시 후 다시 시도해 주세요.');
});

it('nothing that follows done or error changes the result', async () => {
  show();
  await press();
  await hear(900, 'done', { content: '가', elapsedMs: 880, model: 'test-model', usedTools: [] });
  let calls = changed.mock.calls.length;
  await hear(10, 'chunk', { delta: '나' });
  answer.error(new TypeError('network error'));
  await pass();
  expect(changed).toHaveBeenCalledTimes(calls);
  expect(status()).toBe('답변이 끝났습니다.');

  await press();
  await hear(900, 'error', { message: 'boom' });
  calls = changed.mock.calls.length;
  answer.error(new TypeError('network error'));
  await pass();
  expect(changed).toHaveBeenCalledTimes(calls);
  expect(status()).toBe('응답을 가져오지 못했습니다. 잠시 후 다시 시도해 주세요.');
});

it('중지 ends a running question, which is then shown as stopped and not as failed', async () => {
  show();
  expect(screen.queryByRole('button', { name: '중지' })).toBeNull();
  await press();
  await hear(100, 'status', { stage: 'connecting' });
  await hear(400, 'tools_ready', { count: 27, ms: 380 });
  await pass(700);
  await press('중지');
  expect(fetchMock.mock.calls[0][1]!.signal!.aborted).toBe(true);
  expect(changed.mock.lastCall![0].at(-1)).toEqual({ type: 'stopped', at: 1200 });
  expect(status()).toBe('질문을 중지했습니다.');
  expect(active()).toEqual([]);
  expect(node('bedrock').getAttribute('data-state')).toBe('unknown');
  expect(screen.getByRole('img').querySelector('[data-state=failed]')).toBeNull();
  expect(log().at(-1)).toEqual(['0.5초', '추론', '중지됨']);
  expect(screen.queryByRole('button', { name: '중지' })).toBeNull();
  expect(button().disabled).toBe(false);

  await press();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(log()).toEqual([['0초', '전송', '진행 중']]);
});

it('401 is shown as a login problem, not as a server failure', async () => {
  reply = () => Response.json({ error: 'unauthorized' }, { status: 401 });
  show();
  await press();
  expect(changed.mock.lastCall![0].at(-1)).toMatchObject({ type: 'error', reason: 'auth' });
  expect(status()).toBe('세션이 만료되었습니다. 다시 로그인해 주세요.');
  expect(active()).toEqual([]);
});

it('an error of the server is shown as failed, without the original error', async () => {
  const { container } = show();
  await press();
  await hear(100, 'error', { message: 'secret detail' });
  expect(changed.mock.lastCall![0].at(-1)).toMatchObject({ type: 'error', reason: 'server' });
  expect(status()).toBe('응답을 가져오지 못했습니다. 잠시 후 다시 시도해 주세요.');
  expect(container.textContent).not.toContain('secret detail');
});
