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
