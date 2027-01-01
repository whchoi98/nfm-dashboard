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
/** Busy it can keep the focus, so it is not disabled. */
const isBusy = () => button().getAttribute('aria-disabled') === 'true';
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
  // This page is about all clusters, whatever is chosen on another one.
  sessionStorage.setItem('nfm-analytics-filters', JSON.stringify({ cluster: 'one' }));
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
  expect(body(0)).toEqual({ messages: [{ role: 'user', content: chosen }], lang: 'ko',
    // Without it the server answers as for a page that cannot show figures.
    view: { range: '1h', namespace: 'all', category: 'all', cluster: 'all', retrans: 10, timeout: 5, sigma: 3 } });
  sessionStorage.clear();
  // One question at a time.
  expect(isBusy()).toBe(true);
  expect(screen.getByRole<HTMLFieldSetElement>('group', { name: '질문 선택' }).disabled).toBe(true);
  fireEvent.click(button());
  await pass(40_000);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  cleanup();

  show('en');
  expect(screen.getByText('This uses Bedrock and has a cost')).toBeTruthy();
  await press('Send question');
  const first = screen.getAllByRole('radio')[0].closest('label')!.textContent!;
  expect(first).not.toMatch(/[가-힣]/);
  expect(body(1)).toEqual({ messages: [{ role: 'user', content: first }], lang: 'en', view: expect.any(Object) });
});

it('the map follows the events; the log lists them with their times', async () => {
  show();
  expect(screen.queryByRole('log')).toBeNull();
  await press();
  expect(active()).toEqual(['browser', 'cloudfront', 'alb', 'app']);
  expect(log()).toEqual([['0초', '전송', '진행 중']]);

  await hear(100, 'status', { stage: 'connecting' });
  expect(active()).toEqual(['app', 'gateway']);
  await hear(400, 'tools_ready', { count: 27, ms: 380, cached: false });
  expect(active()).toEqual(['app', 'bedrock']);
  await hear(2000, 'status', { stage: `tool:${NFM_TOOL}` });
  expect(active()).toEqual(['gateway', 'toolNfm']);
  expect(node('toolNfm').textContent).toContain('get_network_health');
  await hear(700, 'tool_end', { name: NFM_TOOL, ok: false, delivered: true, ms: 690 });
  expect(node('toolNfm').getAttribute('data-state')).toBe('failed');
  await hear(0, 'status', { stage: `tool:${DDB_TOOL}` });
  await hear(150, 'tool_end', { name: DDB_TOOL, ok: true, delivered: true, ms: 148 });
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

it('shows what the Decider and the figures came to', async () => {
  show();
  await press();
  await hear(20, 'status', { stage: 'deciding' });
  expect(active()).toEqual(['app', 'decider']);
  await hear(230, 'decision', { by: 'decider', state: 'answered', kind: 'reliability', confidence: 0.9, deep: false,
    resources: false, ms: 228 });
  expect(node('decider').getAttribute('data-state')).toBe('ok');
  expect(node('decider').textContent).toContain('228 ms');
  await hear(0, 'status', { stage: 'figures' });
  expect(active()).toEqual(['app', 'cloudwatch', 'dynamodb']);
  await hear(900, 'figures', { state: 'shown', figures: { kind: 'reliability', sources: ['dynamodb'] }, ms: 890 });
  await hear(0, 'status', { stage: 'analyzing' });
  expect(node('dynamodb').getAttribute('data-state')).toBe('ok');
  expect(node('cloudwatch').getAttribute('data-state')).not.toBe('ok');
  expect(log()).toEqual([
    ['0초', '전송', '정상'],
    ['0초', '분류', '228 ms', '정상'],
    ['0.3초', '수치 계산', '890 ms', '정상'],
    ['1.2초', '추론', '진행 중'],
  ]);
});

it('says that no Decider is configured', async () => {
  show();
  await press();
  await hear(5, 'decision', { by: 'decider', state: 'not_configured', kind: null, confidence: null, deep: false,
    resources: false, ms: null });
  await hear(1, 'status', { stage: 'connecting' });
  expect(node('decider').getAttribute('data-state')).toBe('unused');
  expect(node('decider').textContent).toContain('설정하지 않음');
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
  expect(isBusy()).toBe(false);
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
  await hear(400, 'tools_ready', { count: 27, ms: 380, cached: false });
  answer.close();
  await pass();
  expect(changed.mock.lastCall![0].at(-1)).toMatchObject({ type: 'error', reason: 'cut' });
  expect(active()).toEqual([]);
  expect(node('bedrock').getAttribute('data-state')).toBe('failed');
  expect(log().at(-1)).toEqual(['0.5초', '추론', '실패']);
  expect(status()).toBe('답변이 끝나기 전에 연결이 끊겼습니다.');
  expect(isBusy()).toBe(false);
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

const failedNodes = () =>
  [...screen.getByRole('img').querySelectorAll('[data-state=failed]')].map((n) => n.getAttribute('data-node'));

it('a gateway that fails after the tool list came from the cache is shown as failed, not its tool', async () => {
  show();
  await press();
  await hear(100, 'status', { stage: 'connecting' });
  await hear(1, 'tools_ready', { count: 27, ms: 0, cached: true });
  expect(node('gateway').textContent).toContain('캐시 사용');
  expect(node('gateway').textContent).not.toContain('ms');
  await hear(900, 'status', { stage: `tool:${NFM_TOOL}` });
  await hear(120, 'tool_end', { name: NFM_TOOL, ok: false, delivered: false, ms: 118 });
  await hear(0, 'status', { stage: 'analyzing' });
  await hear(900, 'chunk', { delta: '가' });
  await hear(900, 'done', { content: '가', elapsedMs: 2900, model: 'test-model', usedTools: [NFM_TOOL] });
  expect(failedNodes()).toEqual(['gateway']);
  expect(node('gateway').textContent).toContain('실패');
  expect(node('toolNfm').textContent).toContain('확인할 수 없음');
  expect(log()).toContainEqual(['1초', 'get_network_health', '118 ms', '실패']);
});

it('no event for 45 s ends the question as cut off', async () => {
  show();
  await press();
  await hear(100, 'status', { stage: 'connecting' });
  await hear(400, 'tools_ready', { count: 27, ms: 380, cached: false });
  await pass(44_999);
  expect(active()).toEqual(['app', 'bedrock']);
  await pass(1);
  expect(changed.mock.lastCall![0].at(-1)).toEqual({ type: 'error', reason: 'cut', at: 45_500 });
  expect(fetchMock.mock.calls[0][1]!.signal!.aborted).toBe(true);
  expect(active()).toEqual([]);
  expect(node('bedrock').getAttribute('data-state')).toBe('failed');
  expect(status()).toBe('답변이 끝나기 전에 연결이 끊겼습니다.');
  expect(isBusy()).toBe(false);
});

it('a keepalive and every other event start the 45 s again', async () => {
  show();
  await press();
  for (let i = 0; i < 6; i++) await hear(40_000, 'status', { stage: 'keepalive' });
  expect(isBusy()).toBe(true);
  // Only the first of these is recorded, and the questions at the end are not at all.
  await hear(40_000, 'chunk', { delta: '가' });
  await hear(40_000, 'chunk', { delta: '나' });
  await hear(40_000, 'followups', { questions: ['q'] });
  await hear(40_000, 'done', { content: '가나', elapsedMs: 1, model: 'test-model', usedTools: [] });
  const calls = changed.mock.calls.length;
  await pass(120_000);
  expect(status()).toBe('답변이 끝났습니다.');
  expect(changed).toHaveBeenCalledTimes(calls);
});

it('a request without any response is over after 45 s as well', async () => {
  fetchMock.mockImplementationOnce(() => new Promise<Response>(() => {}));
  show();
  await press();
  await pass(45_000);
  expect(status()).toBe('답변이 끝나기 전에 연결이 끊겼습니다.');
});

it('leaving the page ends the waiting, too', async () => {
  const { unmount } = show();
  await press();
  unmount();
  const calls = changed.mock.calls.length;
  await pass(120_000);
  expect(changed).toHaveBeenCalledTimes(calls);
});

it('the send button keeps the focus while a question runs', async () => {
  show();
  button().focus();
  await press();
  expect(isBusy()).toBe(true);
  expect(button().disabled).toBe(false);
  expect(document.activeElement).toBe(button());
});

it.each([
  ['it is pressed', () => press('중지')],
  ['the answer ends', () => hear(100, 'done', { content: '가', elapsedMs: 900, model: 'test-model', usedTools: [] })],
  ['the stream breaks', async () => { answer.close(); await pass(); }],
])('when 중지 disappears because %s, its focus goes to the send button', async (_, end) => {
  show();
  await press();
  button('중지').focus();
  await end();
  expect(screen.queryByRole('button', { name: '중지' })).toBeNull();
  expect(document.activeElement).toBe(button());
});

it('the end of a question takes the focus from nothing but 중지', async () => {
  show();
  await press();
  const drawing = screen.getByRole('group', { name: '시스템 구조 그림' });
  drawing.focus();
  await hear(100, 'done', { content: '가', elapsedMs: 900, model: 'test-model', usedTools: [] });
  expect(document.activeElement).toBe(drawing);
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
  await hear(400, 'tools_ready', { count: 27, ms: 380, cached: false });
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
  expect(isBusy()).toBe(false);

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
