// The measured page load: the button, what the drawing shows of it and how it fails. Only fetch is replaced.
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import { traceState, type TraceInput, type TracePayload } from '@/lib/system-map/state';
import { SystemMap } from './SystemMap';
import { TracePanel } from './TracePanel';

const server = (over: Partial<TracePayload> = {}): TracePayload => ({
  serverMs: 240,
  record: { ok: true, ms: 9 },
  flows: { ok: true, ms: 31, cached: false },
  cloudwatch: { ok: true, ms: 220, cached: false },
  ...over,
});
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What the next request answers; it rejects when its signal is aborted, as fetch does. */
let reply: () => Response | Promise<Response>;
const fetchMock = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
  init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  Promise.resolve(reply()).then(resolve, reject);
}));
const changed = vi.fn();

function Harness() {
  const [input, setInput] = useState<TraceInput>({ status: 'idle' });
  return (
    <>
      <TracePanel input={input} onChange={(next) => { changed(next); setInput(next); }} />
      <SystemMap flow="trace" view={traceState(input)} step={null} />
    </>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  reply = () => Response.json(server());
  fetchMock.mockClear();
  changed.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = () => render(<LanguageProvider><Harness /></LanguageProvider>);
const button = () => screen.getByRole<HTMLButtonElement>('button', { name: '요청 보내기' });
/** Busy it can keep the focus, so it is not disabled. */
const isBusy = () => button().getAttribute('aria-disabled') === 'true';
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const press = async () => {
  fireEvent.click(button());
  await pass();
};
const node = (id: string) => screen.getByRole('img').querySelector<SVGGElement>(`[data-node="${id}"]`)!;
const status = () => screen.getByRole('status').textContent;

it('요청 보내기 calls /api/system/trace once and does nothing more until it ends', async () => {
  reply = async () => {
    await wait(400);
    return Response.json(server());
  };
  show();
  await pass(120_000);
  expect(fetchMock).not.toHaveBeenCalled();

  await press();
  expect(isBusy()).toBe(true);
  expect(node('app').getAttribute('data-state')).toBe('active');
  fireEvent.click(button());
  await pass(399);
  expect(isBusy()).toBe(true);
  await pass(1);
  expect(isBusy()).toBe(false);
  expect(node('app').getAttribute('data-state')).toBe('ok');
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/system/trace']);

  await pass(120_000);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('total time runs from the click to the parsed body, and x-amz-cf-pop is read from the response', async () => {
  reply = async () => {
    await wait(300);
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        await wait(100);
        controller.enqueue(new TextEncoder().encode(JSON.stringify(server())));
        controller.close();
      },
    });
    return new Response(body, { headers: { 'x-amz-cf-pop': 'ICN57-P1' } });
  };
  show();
  await press();
  await pass(399);
  expect(isBusy()).toBe(true);
  await pass(1);
  expect(node('browser').textContent).toContain('400 ms');
  expect(node('alb').textContent).toContain('네트워크 160 ms');
  expect(node('cloudfront').textContent).toContain('위치 ICN57-P1');
  expect(node('dynamodb').textContent).toContain('31 ms');
  expect(node('cloudwatch').textContent).toContain('220 ms');
  expect(status()).toContain('전체 400 ms');
});

it('the button keeps the focus while the request runs and after it', async () => {
  reply = async () => {
    await wait(400);
    return Response.json(server());
  };
  show();
  button().focus();
  await press();
  expect(isBusy()).toBe(true);
  expect(button().disabled).toBe(false);
  expect(document.activeElement).toBe(button());
  fireEvent.click(button());
  await pass(400);
  expect(document.activeElement).toBe(button());
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('a slow DynamoDB is seen also when the flows were cached', async () => {
  reply = async () => {
    await wait(4060);
    return Response.json(server({ serverMs: 4005, record: { ok: true, ms: 4000 },
      flows: { ok: true, ms: 0, cached: true }, cloudwatch: { ok: true, ms: 0, cached: true } }));
  };
  show();
  await press();
  await pass(4060);
  expect(node('dynamodb').textContent).toContain('4,000 ms');
  expect(node('app').textContent).toContain('서버 4,005 ms');
  expect(node('alb').textContent).toContain('네트워크 55 ms');
  expect(node('browser').textContent).toContain('4,060 ms');
  expect(node('cloudwatch').textContent).toContain('캐시 사용');
});

it('a second request replaces the first result', async () => {
  show();
  await press();
  expect(node('dynamodb').textContent).toContain('31 ms');

  reply = async () => {
    await wait(50);
    return Response.json(server({ record: { ok: true, ms: 7 }, flows: { ok: true, ms: 0, cached: true } }));
  };
  await press();
  // Nothing of the first one is left while the second is under way.
  expect(node('dynamodb').textContent).toContain('아직 측정하지 않음');
  expect(status()).not.toContain('ms');
  await pass(50);
  expect(node('dynamodb').textContent).toContain('7 ms');
  expect(node('browser').textContent).toContain('50 ms');
});

it('401 is shown as a login problem, not as a server failure', async () => {
  reply = () => Response.json({ error: 'unauthorized' }, { status: 401 });
  show();
  await press();
  expect(status()).toBe('세션이 만료되었습니다. 다시 로그인해 주세요.');
  expect(node('alb').getAttribute('data-state')).toBe('failed');
  expect(node('dynamodb').getAttribute('data-state')).toBe('unknown');
  expect(isBusy()).toBe(false);
});

it.each([
  ['an error status', () => Response.json({ error: 'secret detail' }, { status: 500 })],
  ['a body that is not JSON', () => new Response('<html>')],
  ['no connection', () => Promise.reject(new TypeError('Failed to fetch'))],
])('%s is shown as failed, without the original error', async (_, answer) => {
  reply = answer;
  show();
  await press();
  expect(status()).toBe('응답을 가져오지 못했습니다. 잠시 후 다시 시도해 주세요.');
  expect(node('alb').getAttribute('data-state')).toBe('failed');
});

it('a request without an answer in 30 s is aborted and shown as failed', async () => {
  reply = () => new Promise(() => {});
  show();
  await press();
  await pass(29_999);
  expect(isBusy()).toBe(true);
  await pass(1);
  expect(fetchMock.mock.calls[0][1]!.signal!.aborted).toBe(true);
  expect(status()).toContain('30초 안에 응답이 오지 않아');
  expect(node('alb').getAttribute('data-state')).toBe('failed');

  // The limit is that of one request.
  reply = () => Response.json(server());
  await press();
  await pass(60_000);
  expect(node('alb').getAttribute('data-state')).toBe('ok');
});

it('leaving the page aborts the request and reports nothing more', async () => {
  reply = () => new Promise(() => {});
  const { unmount } = show();
  await press();
  changed.mockClear();
  unmount();
  await pass(60_000);
  expect(fetchMock.mock.calls[0][1]!.signal!.aborted).toBe(true);
  expect(changed).not.toHaveBeenCalled();
});
