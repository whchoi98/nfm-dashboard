// Component tests for the reworked ChatPanel (Phase 5 Task 4): guided empty
// state, mocked SSE stream → live bubble + follow-up chips, Stop keeps the
// partial answer, localized error + retry. sendSse is mocked so every test
// drives the stream deterministically (no network, no timers).
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import type { SseHandlers, SseRequest } from '@/lib/use-sse';
import type { Decision, Figures } from '@/lib/chat/types';
import { forgetChat } from '@/lib/chat-launcher';
import ChatPanel from './ChatPanel';

// Partial mock: stub the network (sendSse) but keep the real sseErrorKey so
// the error-localization path under test uses the production mapping.
vi.mock('@/lib/use-sse', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/use-sse')>()),
  sendSse: vi.fn(),
}));
import { sendSse } from '@/lib/use-sse';

const sendSseMock = vi.mocked(sendSse);

let handlers: SseHandlers;
let abortMock: Mock<() => void>;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  abortMock = vi.fn<() => void>();
  sendSseMock.mockReset();
  sendSseMock.mockImplementation((_url, _body, h) => {
    handlers = h;
    return { done: Promise.resolve(), abort: abortMock } satisfies SseRequest;
  });
});

// No vitest globals in this repo, so testing-library's auto-cleanup does not
// register itself — clean the DOM between tests explicitly.
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderPanel() {
  return render(
    <LanguageProvider>
      <ChatPanel />
    </LanguageProvider>,
  );
}

function typeAndSend(text: string) {
  const input = screen.getByTestId('chat-input');
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

function lastRequestMessages() {
  const body = sendSseMock.mock.calls[sendSseMock.mock.calls.length - 1][1] as {
    messages: { role: string; content: string }[];
  };
  return body.messages;
}

describe('ChatPanel', () => {
  it('shows 5 suggested prompts when empty and clicking one sends it', () => {
    renderPanel();
    const box = screen.getByTestId('chat-suggestions');
    const chips = within(box).getAllByRole('button');
    expect(chips).toHaveLength(5);
    expect(chips[0].textContent).toBe(ko['chat.suggested.1']);

    fireEvent.click(chips[0]);
    expect(sendSseMock).toHaveBeenCalledTimes(1);
    expect(sendSseMock.mock.calls[0][0]).toBe('/api/ai');
    const msgs = lastRequestMessages();
    expect(msgs[msgs.length - 1]).toEqual({ role: 'user', content: ko['chat.suggested.1'] });
    // conversation started — the guided empty state is gone
    expect(screen.queryByTestId('chat-suggestions')).toBeNull();
  });

  it('streams chunks into a live bubble, then shows follow-up chips that resend', () => {
    renderPanel();
    const input = screen.getByTestId('chat-input');
    fireEvent.change(input, { target: { value: 'hello' } });
    // Shift+Enter inserts a newline instead of sending
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(sendSseMock).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(sendSseMock).toHaveBeenCalledTimes(1);

    act(() => {
      handlers.onStatus?.({ stage: 'thinking' });
      handlers.onChunk?.({ delta: 'Hello ' });
      handlers.onChunk?.({ delta: 'world' });
    });
    // in-flight bubble renders the partial markdown
    expect(screen.getByText('Hello world')).toBeTruthy();
    expect(screen.queryByTestId('chat-followups')).toBeNull();

    act(() => {
      handlers.onFollowups?.(['x', 'y']);
      handlers.onDone?.({
        content: 'Hello world',
        usedTools: ['get_metrics'],
        elapsedMs: 5,
        model: 'test-model',
      });
    });
    const chips = within(screen.getByTestId('chat-followups')).getAllByRole('button');
    expect(chips.map((c) => c.textContent)).toEqual(['x', 'y']);
    // tool trace footer survives the end of streaming
    const trace = screen.getByTestId('chat-usedtools');
    expect(trace.textContent).toContain('get_metrics');
    expect(trace.textContent).toContain('thinking');

    fireEvent.click(chips[0]);
    expect(sendSseMock).toHaveBeenCalledTimes(2);
    const msgs = lastRequestMessages();
    expect(msgs[msgs.length - 1]).toEqual({ role: 'user', content: 'x' });
  });

  it('Stop aborts the request and keeps the partial answer in the history', () => {
    renderPanel();
    typeAndSend('question');
    act(() => {
      handlers.onChunk?.({ delta: 'partial answer' });
    });

    const stopBtn = screen.getByTestId('chat-stop');
    expect(stopBtn.getAttribute('aria-label')).toBe(ko['chat.stop']);
    fireEvent.click(stopBtn);

    expect(abortMock).toHaveBeenCalledTimes(1);
    // partial text settled into the list; input is back to Send mode
    expect(screen.getByText('partial answer')).toBeTruthy();
    expect(screen.queryByTestId('chat-stop')).toBeNull();
    expect(screen.getByTestId('chat-send')).toBeTruthy();
    // Stop ran the finish path itself: the partial answer is persisted
    const stored = JSON.parse(sessionStorage.getItem('nfm-chat') ?? '[]');
    expect(stored[stored.length - 1]).toMatchObject({ role: 'assistant', content: 'partial answer' });
  });

  it.each([
    ['the logout of this page', () => forgetChat()],
    ['the logout of the page around the frame', () => window.dispatchEvent(new StorageEvent('storage', { key: null }))],
  ])('%s ends an answer that is still coming and writes nothing back', (_name, logOut) => {
    renderPanel();
    typeAndSend('question');
    act(() => handlers.onChunk?.({ delta: 'partial answer' }));
    act(() => { logOut(); sessionStorage.clear(); });
    expect(abortMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('partial answer')).toBeNull();
    expect(screen.queryByText('question')).toBeNull();
    expect(screen.queryByTestId('chat-stop')).toBeNull();
    expect(sessionStorage.getItem('nfm-chat')).toBeNull();
  });

  it('localizes stable error tokens and Retry re-sends the last user message', () => {
    renderPanel();
    typeAndSend('who am i');
    act(() => {
      handlers.onError?.({ message: 'unauthorized' });
    });
    expect(screen.getByText(ko['chat.errAuth'])).toBeTruthy();

    fireEvent.click(screen.getByTestId('chat-retry'));
    expect(sendSseMock).toHaveBeenCalledTimes(2);
    const msgs = lastRequestMessages();
    expect(msgs[msgs.length - 1]).toEqual({ role: 'user', content: 'who am i' });
    // banner cleared while the retried request is in flight
    expect(screen.queryByText(ko['chat.errAuth'])).toBeNull();

    // non-auth tokens fall back to the generic message
    act(() => {
      handlers.onError?.({ message: 'HTTP 500' });
    });
    expect(screen.getByText(ko['chat.errGeneric'])).toBeTruthy();
    expect(screen.getByTestId('chat-retry')).toBeTruthy();
  });

  it.each([
    ['failed', () => act(() => handlers.onError?.({ message: 'HTTP 500' }))],
    ['was stopped', () => fireEvent.click(screen.getByTestId('chat-stop'))],
  ])('says below the text that an answer that %s is not complete', (_, end) => {
    renderPanel();
    typeAndSend('q');
    act(() => handlers.onChunk?.({ delta: 'half of' }));
    expect(screen.queryByText(ko['chat.export.partial'])).toBeNull();
    end();
    const answer = screen.getByTestId('chat-assistant-msg');
    expect(answer.textContent).toContain('half of');
    // Text and an icon, so that it does not depend on a color.
    expect(within(answer).getByText(ko['chat.export.partial']).querySelector('svg')).not.toBeNull();
  });

  it('tools_ready and tool_end do not change the chat', async () => {
    const real = await vi.importActual<typeof import('@/lib/use-sse')>('@/lib/use-sse');
    const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    /** The chat after a stream of these frames, read by the real sendSse; the stream stays open. */
    const chatAfter = async (frames: string[]) => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({
        start(c) { c.enqueue(new TextEncoder().encode(frames.join(''))); },
      }))));
      sendSseMock.mockImplementation(real.sendSse);
      sessionStorage.clear();
      renderPanel();
      typeAndSend('q');
      await screen.findByText('half');
      const text = document.body.textContent;
      cleanup();
      return text;
    };
    const tool = frame('status', { stage: 'tool:nfm' });
    const chunk = frame('chunk', { delta: 'half' });
    const without = await chatAfter([tool, chunk]);
    const withNew = await chatAfter([frame('tools_ready', { count: 27, ms: 5 }), tool,
      frame('tool_end', { name: 'nfm', ok: false, ms: 9 }), chunk]);
    expect(withNew).toBe(without);
  });

  describe('the question of a page button', () => {
    const hint = { kind: 'map' as const, deep: true, view: { namespace: 'all' } };
    const panel = (id: number, text = 'why?') => (
      <StrictMode><LanguageProvider><ChatPanel draft={{ id, text, hint, send: true }} /></LanguageProvider></StrictMode>
    );
    const settled = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });

    it('is sent at once, one time, after the earlier messages', async () => {
      sessionStorage.setItem('nfm-chat', JSON.stringify([{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }]));
      const { rerender } = render(panel(1));
      await settled();
      rerender(panel(1));
      await settled();
      expect(sendSseMock).toHaveBeenCalledTimes(1);
      expect(abortMock).not.toHaveBeenCalled();
      expect(lastRequestMessages().map((m) => m.content)).toEqual(['a', 'b', 'why?']);
      expect(sendSseMock.mock.calls[0][1]).toMatchObject({ hint, view: { namespace: 'all' } });
      expect((screen.getByTestId('chat-input') as HTMLTextAreaElement).value).toBe('');
    });

    it('waits in front of a text that somebody is writing', async () => {
      const { rerender } = render(<StrictMode><LanguageProvider><ChatPanel /></LanguageProvider></StrictMode>);
      fireEvent.change(screen.getByTestId('chat-input'), { target: { value: 'my own' } });
      rerender(panel(1));
      await settled();
      expect(sendSseMock).not.toHaveBeenCalled();
      expect((screen.getByTestId('chat-input') as HTMLTextAreaElement).value).toBe('my own');
      expect(screen.getByText(ko['chat.draftKept'])).toBeTruthy();
    });

    it('is not sent into an answer that still comes, and not after it either', async () => {
      const { rerender } = render(<LanguageProvider><ChatPanel /></LanguageProvider>);
      typeAndSend('first');
      rerender(<LanguageProvider><ChatPanel draft={{ id: 1, text: 'why?', hint, send: true }} /></LanguageProvider>);
      await settled();
      act(() => handlers.onDone?.({ content: 'done', elapsedMs: 1, model: 'm' }));
      await settled();
      expect(sendSseMock).toHaveBeenCalledTimes(1);
    });
  });

  it('applies each draft id once, under StrictMode effects and re-renders', () => {
    const panel = (id: number) => (
      <StrictMode>
        <LanguageProvider>
          <ChatPanel draft={{ id, text: 'why?' }} />
        </LanguageProvider>
      </StrictMode>
    );
    const { rerender } = render(panel(1));
    const input = screen.getByTestId('chat-input') as HTMLTextAreaElement;
    expect(input.value).toBe('why?');
    expect(screen.queryByText(ko['chat.draftKept'])).toBeNull();

    fireEvent.change(input, { target: { value: '' } });
    rerender(panel(1));
    expect(input.value).toBe('');

    rerender(panel(2));
    expect(input.value).toBe('why?');
    expect(sendSseMock).not.toHaveBeenCalled();
  });

});

describe('figures before the answer', () => {
  const FIGURES: Figures = {
    kind: 'cost', period: '3h', namespace: 'shop', category: null, cluster: null, href: '/cost?range=3h&namespace=shop', sources: ['dynamodb'],
    filters: { range: '3h', namespace: 'shop', category: 'INTER_VPC', cluster: 'all' },
    notes: [{ key: 'cost.estimateNote' }], facts: [{ labelKey: 'cost.windowTotal', unit: 'usd', value: 4.87 }],
    tables: [{ titleKey: 'chat.figures.t.costPaths', total: 7, rows: [['shop/a_b', 4.5]],
      columns: [{ labelKey: 'chat.figures.c.path', unit: 'label' }, { labelKey: 'chat.figures.c.usd', unit: 'usd' }] }],
  };
  const DECISION: Decision = { by: 'decider', state: 'answered', kind: 'cost', confidence: 0.9, deep: true, resources: false, ms: 9 };
  const body = (call = sendSseMock.mock.calls.length - 1) => sendSseMock.mock.calls[call][1] as Record<string, unknown>;
  const figures = () => act(() => handlers.onFigures?.({ state: 'shown', figures: FIGURES, ms: 5 }));
  const done = (form: 'short' | 'deep' | 'full', content = 'Because.') =>
    act(() => handlers.onDone?.({ content, elapsedMs: 1, model: 'm', form }));
  const detail = () => screen.queryByRole('button', { name: ko['chat.detail'] });

  it('a suggested question tells its kind, a typed one does not', () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: ko['chat.suggested.2'] }));
    expect(body().hint).toEqual({ kind: 'cost' });
    done('full');
    typeAndSend(ko['chat.suggested.2']);
    expect(body()).not.toHaveProperty('hint');
    expect(body()).not.toHaveProperty('detail');
  });

  it('sends the filters of the page and the thresholds of the settings', () => {
    sessionStorage.setItem('nfm-analytics-filters', JSON.stringify({ range: '24h', namespace: 'shop' }));
    localStorage.setItem('nfm-settings', JSON.stringify({ retransThreshold: 20, timeoutThreshold: 8, anomalySigma: 2 }));
    renderPanel();
    typeAndSend('q');
    expect(body().view).toEqual({ range: '24h', namespace: 'shop', category: 'all', cluster: 'all', retrans: 20, timeout: 8, sigma: 2 });
    sessionStorage.clear();
    localStorage.setItem('nfm-settings', JSON.stringify({ defaultRange: '3h' }));
    done('full');
    typeAndSend('q');
    expect(body().view).toMatchObject({ range: '3h', namespace: 'all' });
  });

  it('shows them above the answer from the moment they arrive, with a link to the page', () => {
    renderPanel();
    typeAndSend('q');
    act(() => handlers.onStatus?.({ stage: 'deciding' }));
    expect(screen.getByTestId('chat-status').textContent).toBe(ko['chat.deciding']);
    act(() => handlers.onStatus?.({ stage: 'figures' }));
    expect(screen.getByTestId('chat-status').textContent).toBe(ko['chat.readingFigures']);
    figures();
    expect(screen.getByTestId('chat-status').textContent).toBe(ko['chat.thinking']);

    const box = screen.getByTestId('chat-figures');
    expect(box.textContent).toContain('대시보드 수치, 최근 3시간, 네임스페이스 shop');
    expect(box.textContent).toContain('$4.87');
    expect(within(box).getAllByRole('cell').map((c) => c.textContent)).toEqual(['shop/a_b', '$4.50']);
    expect(within(box).getByRole('table', { name: ko['chat.figures.t.costPaths'] })).toBeTruthy();
    expect(box.textContent).toContain('외 6건');
    expect(box.textContent).toContain(ko['cost.estimateNote']);
    const link = within(box).getByRole('link', { name: new RegExp(ko['chat.figures.open']) });
    expect(link.getAttribute('href')).toBe('/cost?range=3h&namespace=shop');
    expect(link.getAttribute('target')).toBe('_blank');

    act(() => handlers.onChunk?.({ delta: 'Because.' }));
    done('short');
    const answer = screen.getByTestId('chat-assistant-msg');
    expect(answer.textContent!.indexOf('$4.50')).toBeLessThan(answer.textContent!.indexOf('Because.'));
    expect(answer.querySelector('details')).toBeNull(); // no tool was used
  });

  it('the next question carries them, so that it can refer to a row', () => {
    renderPanel();
    typeAndSend('q1');
    figures();
    done('short');
    typeAndSend('why the first one?');
    const messages = lastRequestMessages();
    expect(messages).toHaveLength(3);
    expect(messages[1].content).toContain('| shop/a_b | $4.50 |');
    expect(messages[1].content.endsWith('\n\nBecause.')).toBe(true);
    expect(messages[2].content).toBe('why the first one?');
  });

  it('"in detail" asks the same question again with the kind of the first answer', () => {
    renderPanel();
    typeAndSend('q');
    expect(detail()).toBeNull();
    act(() => handlers.onDecision?.(DECISION));
    figures();
    done('deep');
    fireEvent.click(detail()!);
    expect(sendSseMock).toHaveBeenCalledTimes(2);
    expect(body()).toMatchObject({ detail: true, hint: { kind: 'cost', deep: true } });
    expect(lastRequestMessages().map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(lastRequestMessages()[2].content).toBe('q');
    figures();
    done('full');
    expect(detail()).toBeNull();
  });

  describe('the period and the filters of a question', () => {
    const pageFilters = (filters: object) => sessionStorage.setItem('nfm-analytics-filters', JSON.stringify(filters));
    /** A typed question, answered with figures of 3 hours in the namespace shop. */
    const first = () => {
      pageFilters({ range: '1h', namespace: 'all', category: 'INTER_VPC' });
      renderPanel();
      typeAndSend('재전송이 많은 곳? 3시간, shop 네임스페이스');
      act(() => handlers.onDecision?.({ ...DECISION, deep: false }));
      figures();
      done('short');
    };

    it('a typed question or a follow-up after figures means theirs', () => {
      first();
      typeAndSend('타임아웃은?');
      expect(body().view).toMatchObject({ range: '3h', namespace: 'shop', category: 'INTER_VPC' });
      act(() => handlers.onFigures?.({ state: 'shown', ms: 5,
        figures: { ...FIGURES, period: 'latest', namespace: null, category: null, filters: { range: '7d', namespace: 'all', category: 'INTER_AZ', cluster: 'all' } } }));
      act(() => handlers.onFollowups?.(['비용은?']));
      done('short');
      fireEvent.click(screen.getByRole('button', { name: '비용은?' }));
      expect(body().view).toMatchObject({ range: '7d', namespace: 'all', category: 'INTER_AZ' });
    });

    it.each([
      ['지금 재전송이 많은 곳은?', { range: '1h', namespace: 'shop' }], ['Which one is it right now?', { range: '1h', namespace: 'shop' }],
      ['전체에서 재전송이 많은 곳은?', { range: '3h', namespace: 'all' }], ['and overall?', { range: '3h', namespace: 'all' }],
      ['현재 전체 비용은?', { range: '1h', namespace: 'all' }],
    ])('"%s" means the filters of the page again', (question, want) => {
      first();
      typeAndSend(question);
      expect(body().view).toMatchObject({ ...want, category: 'INTER_VPC' });
    });

    it('unless the filters of the page have changed since, or the last answer had none', () => {
      first();
      pageFilters({ range: '24h', namespace: 'data' });
      typeAndSend('타임아웃은?');
      expect(body().view).toMatchObject({ range: '24h', namespace: 'data', category: 'all' });
      done('full');
      typeAndSend('비용은?');
      expect(body().view).toMatchObject({ range: '24h', namespace: 'data' });
    });

    it('a button means those of its page, and what it says itself', () => {
      first();
      const panel = (id: number, view?: object) => (
        <LanguageProvider><ChatPanel draft={{ id, text: 'why?', hint: { kind: 'workload', ...(view ? { view } : {}) } }} /></LanguageProvider>);
      cleanup();
      const { rerender } = render(panel(1));
      fireEvent.click(screen.getByTestId('chat-send'));
      expect(body().view).toMatchObject({ range: '1h', namespace: 'all', category: 'INTER_VPC' });
      done('full');
      rerender(panel(2, { category: 'all' }));
      fireEvent.click(screen.getByTestId('chat-send'));
      expect(body().view).toMatchObject({ range: '1h', category: 'all' });
    });

    it('"in detail" and a retry keep those of the first time', () => {
      first();
      pageFilters({ range: '24h', namespace: 'data' });
      fireEvent.click(detail()!);
      expect(body().view).toMatchObject({ range: '1h', namespace: 'all', category: 'INTER_VPC' });
      pageFilters({ range: '15m' });
      act(() => handlers.onError?.({ message: 'HTTP 500' }));
      fireEvent.click(screen.getByTestId('chat-retry'));
      expect(body().view).toMatchObject({ range: '1h', namespace: 'all', category: 'INTER_VPC' });
    });
  });

  it('a retry keeps the kind and the detail', () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: ko['chat.suggested.4'] }));
    figures();
    done('short');
    fireEvent.click(detail()!);
    act(() => handlers.onError?.({ message: 'HTTP 500' }));
    fireEvent.click(screen.getByTestId('chat-retry'));
    expect(body()).toMatchObject({ detail: true, hint: { kind: 'dns' } });
    expect(lastRequestMessages().map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });

  it.each([
    ['failed', () => act(() => handlers.onError?.({ message: 'HTTP 500' }))],
    ['was stopped', () => fireEvent.click(screen.getByTestId('chat-stop'))],
  ])('stay when the answer %s before its first word', (_, end) => {
    renderPanel();
    typeAndSend('q');
    figures();
    end();
    expect(screen.getByTestId('chat-figures').textContent).toContain('$4.50');
    expect(screen.getByText(ko['chat.export.partial'])).toBeTruthy();
    typeAndSend('next');
    expect(lastRequestMessages().every((m) => m.content.trim() !== '')).toBe(true);
  });

  it('without figures the chat is as before', () => {
    renderPanel();
    typeAndSend('q');
    act(() => handlers.onDecision?.({ ...DECISION, state: 'not_configured', kind: null }));
    act(() => handlers.onFigures?.({ state: 'none', figures: null, ms: 5 }));
    done('full');
    expect(screen.queryByTestId('chat-figures')).toBeNull();
    expect(detail()).toBeNull();
  });

  it('a question filled in by a button keeps its hint only while it is not changed', () => {
    const hint = { kind: 'workload' as const, deep: true, focus: ['shop/api'] };
    const panel = (id: number) => <LanguageProvider><ChatPanel draft={{ id, text: 'why?', hint }} /></LanguageProvider>;
    const { rerender } = render(panel(1));
    fireEvent.click(screen.getByTestId('chat-send'));
    expect(body().hint).toEqual(hint);
    done('full');
    typeAndSend('why?');
    expect(body()).not.toHaveProperty('hint'); // the draft is used up
    done('full');
    rerender(panel(2));
    typeAndSend('why now?');
    expect(body()).not.toHaveProperty('hint');
  });
});

describe('progress while waiting', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('shows the step and, after 3 seconds, how long it has been', () => {
    vi.useFakeTimers();
    renderPanel();
    typeAndSend('q');
    act(() => handlers.onStatus?.({ stage: 'tool:nfm' }));
    act(() => { vi.advanceTimersByTime(2000); });
    expect(screen.getByTestId('chat-status').textContent).toBe(ko['chat.tool'].replace('{name}', 'nfm'));
    act(() => handlers.onStatus?.({ stage: 'analyzing' }));
    act(() => { vi.advanceTimersByTime(10_000); });
    const status = screen.getByTestId('chat-status').textContent!;
    expect(status).toContain(ko['chat.analyzing']);
    expect(status).toContain(ko['chat.elapsed'].replace('{s}', '12'));
    act(() => handlers.onChunk?.({ delta: 'a' }));
    expect(screen.queryByTestId('chat-status')).toBeNull();
  });

  it('counts each question from its own start', () => {
    vi.useFakeTimers();
    renderPanel();
    typeAndSend('q1');
    act(() => { vi.advanceTimersByTime(20_000); });
    act(() => handlers.onDone?.({ content: 'a', elapsedMs: 1, model: 'm' }));
    typeAndSend('q2');
    act(() => { vi.advanceTimersByTime(4000); });
    expect(screen.getByTestId('chat-status').textContent).toContain(ko['chat.elapsed'].replace('{s}', '4'));
  });
});

describe('saving the chat', () => {
  const saved: { name: string; type: string; text: Promise<string> }[] = [];
  beforeEach(() => {
    saved.length = 0;
    let blob: Blob;
    URL.createObjectURL = vi.fn((b: Blob | MediaSource) => { blob = b as Blob; return 'blob:x'; });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push({ name: this.download, type: blob.type, text: blob.text() });
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const ask = (question: string, answer: string) => {
    typeAndSend(question);
    act(() => handlers.onDone?.({ content: answer, elapsedMs: 1, model: 'm' }));
  };
  const button = (key: 'chat.export.chatAs' | 'chat.export.answerAs', format: string) =>
    screen.getAllByRole('button', { name: ko[key].replace('{format}', format) });

  it('saves one answer with its question as Markdown', async () => {
    renderPanel();
    ask('q1', 'answer **1**');
    ask('q2', 'answer **2**');
    fireEvent.click(button('chat.export.answerAs', 'MD')[1]);
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toMatch(/^nfm-answer-\d{8}-\d{4}\.md$/);
    expect(saved[0].type).toBe('text/markdown;charset=utf-8');
    const text = await saved[0].text;
    expect(text).toContain('> q2');
    expect(text).toContain('answer **2**');
    expect(text).not.toContain('q1');
  });

  it('saves the figures with the answer', async () => {
    renderPanel();
    typeAndSend('q1');
    act(() => handlers.onFigures?.({ state: 'shown', ms: 1, figures: {
      kind: 'dns', period: 'latest', namespace: null, category: null, cluster: null, filters: { range: '1h', namespace: 'all', category: 'all', cluster: 'all' }, facts: [], notes: [], href: '/insights?tab=dns', sources: ['dynamodb'],
      tables: [{ titleKey: 'chat.figures.t.dnsDomains', total: 1, rows: [['*.a_b|c.<b>', 1200]],
        columns: [{ labelKey: 'chat.figures.c.domain', unit: 'text' }, { labelKey: 'chat.figures.c.queries', unit: 'count' }] }] } }));
    act(() => handlers.onDone?.({ content: 'Because.', elapsedMs: 1, model: 'm', form: 'short' }));
    fireEvent.click(button('chat.export.answerAs', 'MD')[0]);
    fireEvent.click(button('chat.export.answerAs', 'HTML')[0]);
    expect(await saved[0].text).toContain('| 도메인 | 조회 |\n| --- | ---: |\n| \\*.a\\_b\\|c.\\<b\\> | 1,200 |');
    expect((await saved[0].text).indexOf('1,200')).toBeLessThan((await saved[0].text).indexOf('Because.'));
    const doc = new DOMParser().parseFromString(await saved[1].text, 'text/html');
    expect([...doc.querySelectorAll('td')].map((c) => c.textContent)).toEqual(['*.a_b|c.<b>', '1,200']);
    expect(doc.querySelector('caption')?.textContent).toBe(ko['chat.figures.t.dnsDomains']);
    expect(doc.querySelector('a')).toBeNull(); // the file is read away from the dashboard
  });

  it('saves the whole chat as a page: the Markdown is rendered and raw HTML stays text', async () => {
    renderPanel();
    ask('q1', '| pod | GB |\n|---|---|\n| a | 1 |');
    ask('q2', 'see <img src=x onerror=alert(1)> and [x](javascript:alert(1))');
    fireEvent.click(button('chat.export.chatAs', 'HTML')[0]);
    expect(saved[0].name).toMatch(/^nfm-chat-\d{8}-\d{4}\.html$/);
    expect(saved[0].type).toBe('text/html;charset=utf-8');
    const doc = new DOMParser().parseFromString(await saved[0].text, 'text/html');
    expect(doc.title).toBe(ko['chat.export.chatTitle']);
    expect(doc.documentElement.lang).toBe('ko');
    expect([...doc.querySelectorAll('td')].map((c) => c.textContent)).toEqual(['a', '1']);
    expect([...doc.querySelectorAll('blockquote')].map((q) => q.textContent?.trim())).toEqual(['q1', 'q2']);
    expect(doc.querySelector('img, script')).toBeNull();
    expect(doc.querySelector('a')?.getAttribute('href') ?? '').not.toContain('javascript');
    expect(doc.querySelector('button')).toBeNull();
  });

  it('marks an answer that the user stopped as incomplete', async () => {
    renderPanel();
    typeAndSend('q');
    act(() => handlers.onChunk?.({ delta: 'half of' }));
    fireEvent.click(screen.getByTestId('chat-stop'));
    fireEvent.click(button('chat.export.answerAs', 'MD')[0]);
    expect(await saved[0].text).toContain(ko['chat.export.partial']);
  });

  it('offers nothing to save before the first message or while an answer streams', () => {
    renderPanel();
    expect(screen.queryByTestId('chat-save')).toBeNull();
    typeAndSend('q');
    act(() => handlers.onChunk?.({ delta: 'par' }));
    const buttons = screen.getAllByRole<HTMLButtonElement>('button', { name: /MD|HTML/ });
    expect(buttons.map((b) => b.disabled)).toEqual([true, true]);
  });
});
