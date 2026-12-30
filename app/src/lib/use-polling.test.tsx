import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { requestRefresh, trackRequest, usePendingRequests } from './refresh-bus';
import { usePolling } from './use-polling';

const ok = () => Promise.resolve(Response.json({ n: 1 }));
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(ok);

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(ok);
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const urls = () => fetchMock.mock.calls.map(([url]) => url);

it('requestRefresh() refetches every mounted poller', async () => {
  renderHook(() => [usePolling('/a'), usePolling('/b')]);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  await act(async () => requestRefresh());
  expect(urls()).toEqual(['/a', '/b', '/a', '/b']);
});

it('a paused poller (enabled=false) is not refetched', async () => {
  const { result } = renderHook(() => usePolling('/a', 30000, false));
  await act(async () => requestRefresh());
  expect(fetchMock).not.toHaveBeenCalled();
  expect(result.current.loading).toBe(false);
});

it('url=null does not fetch and stays loading; setting a url fetches', async () => {
  const { result, rerender } = renderHook(({ url }) => usePolling<{ n: number }>(url), {
    initialProps: { url: null as string | null },
  });
  await act(async () => requestRefresh());
  expect(fetchMock).not.toHaveBeenCalled();
  expect(result.current.loading).toBe(true);

  rerender({ url: '/a' });
  await waitFor(() => expect(result.current.data).toEqual({ n: 1 }));
  expect(urls()).toEqual(['/a']);
  expect(result.current.loading).toBe(false);
});

/** Each call stays pending until settled by hand, and ignores abort. */
function holdFetches() {
  const held: { resolve: (r: Response) => void; reject: (e: Error) => void }[] = [];
  fetchMock.mockImplementation(
    () => new Promise<Response>((resolve, reject) => held.push({ resolve, reject })),
  );
  return held;
}

const renderPending = (url = '/a') =>
  renderHook(
    (props) => ({ pending: usePendingRequests(), poll: usePolling(props.url) }),
    { initialProps: { url } },
  );

it('usePendingRequests returns to 0 after success, failure and unmount', async () => {
  const held = holdFetches();
  const count = renderHook(() => usePendingRequests());

  const success = renderPending();
  expect(count.result.current).toBe(1);
  await act(async () => held[0].resolve(Response.json({})));
  expect(count.result.current).toBe(0);
  success.unmount();

  const failure = renderPending();
  expect(count.result.current).toBe(1);
  await act(async () => held[1].reject(new Error('down')));
  expect(count.result.current).toBe(0);
  expect(failure.result.current.poll.error).toBe('down');
  failure.unmount();

  const gone = renderPending();
  expect(count.result.current).toBe(1);
  act(() => gone.unmount());
  expect(count.result.current).toBe(0);
});

it('a url change mid-request drops the superseded request from the pending count', async () => {
  const held = holdFetches();
  const { result, rerender } = renderPending('/a');
  rerender({ url: '/b' });
  expect(result.current.pending).toBe(1);
  await act(async () => held[1].resolve(Response.json({})));
  expect(result.current.pending).toBe(0);
  // The superseded response arriving late must not drive the count negative.
  await act(async () => held[0].resolve(Response.json({})));
  expect(result.current.pending).toBe(0);
});

it('finishing a tracked request twice counts once', () => {
  const { result } = renderHook(() => usePendingRequests());
  let first = () => {};
  let second = () => {};
  act(() => {
    first = trackRequest();
    second = trackRequest();
  });
  act(() => {
    first();
    first();
  });
  expect(result.current).toBe(1);
  act(() => second());
  expect(result.current).toBe(0);
});

it('an interval poll does not count as pending', async () => {
  vi.useFakeTimers();
  try {
    const held = holdFetches();
    const { result } = renderPending();
    expect(result.current.pending).toBe(1);
    await act(async () => held[0].resolve(Response.json({ n: 1 })));
    await act(async () => vi.advanceTimersByTime(30000));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.pending).toBe(0);
    // A refresh is asked for, so it counts again.
    act(() => requestRefresh());
    expect(result.current.pending).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ['data', () => Promise.resolve(Response.json({ n: 1 }))],
  ['error', () => Promise.reject(new Error('down'))],
])('a url that becomes null clears the old %s', async (_, respond) => {
  fetchMock.mockImplementation(respond);
  const renders: { url: string | null; data: unknown; error: string | null }[] = [];
  const { result, rerender } = renderHook(
    ({ url }) => {
      const poll = usePolling(url);
      renders.push({ url, data: poll.data, error: poll.error });
      return poll;
    },
    { initialProps: { url: '/a' as string | null } },
  );
  await waitFor(() => expect(result.current.loading).toBe(false));

  rerender({ url: null });
  // Not even the first render without a url may show the old target's result.
  for (const r of renders.filter((x) => x.url === null)) {
    expect(r).toEqual({ url: null, data: null, error: null });
  }
  expect(result.current.loading).toBe(true);
});

it('shows only the data of the current url, loading from the very first render with a new one', async () => {
  let release!: (r: Response) => void;
  fetchMock.mockImplementation((url) =>
    url === '/a' ? ok() : new Promise<Response>((r) => { release = r; }));
  const renders: { url: string; data: unknown; loading: boolean }[] = [];
  const { result, rerender } = renderHook(({ url }) => {
    const p = usePolling<{ n: number }>(url);
    renders.push({ url, data: p.data, loading: p.loading });
    return p;
  }, { initialProps: { url: '/a' } });
  await waitFor(() => expect(result.current.data).toEqual({ n: 1 }));

  rerender({ url: '/b' });
  for (const r of renders.filter((x) => x.url === '/b')) {
    expect(r).toEqual({ url: '/b', data: null, loading: true });
  }
  await act(async () => release(Response.json({ n: 2 })));
  expect(result.current).toMatchObject({ data: { n: 2 }, loading: false });
});

it('pausing keeps the data of the same url, and another url shows none of it', async () => {
  const { result, rerender } = renderHook(
    ({ url, enabled }) => usePolling<{ n: number }>(url, 30000, enabled),
    { initialProps: { url: '/a', enabled: true } });
  await waitFor(() => expect(result.current.data).toEqual({ n: 1 }));
  rerender({ url: '/a', enabled: false });
  expect(result.current).toMatchObject({ data: { n: 1 }, loading: false });
  rerender({ url: '/b', enabled: false });
  expect(result.current).toMatchObject({ data: null, loading: false });
});

const fail = () => Promise.resolve(Response.json({ error: 'boom' }, { status: 500 }));
const poll = (initial: string) => renderHook(({ url }) => usePolling<{ n: number }>(url), {
  initialProps: { url: initial },
});

it('does not report the error of the previous url while the new one loads', async () => {
  let release!: (r: Response) => void;
  fetchMock.mockImplementation((url) =>
    url === '/a' ? fail() : new Promise<Response>((r) => { release = r; }));
  const { result, rerender } = poll('/a');
  await waitFor(() => expect(result.current.error).toBe('boom'));

  rerender({ url: '/b' });
  expect(result.current.error).toBeNull();
  await act(async () => release(Response.json({ n: 2 })));
  expect(result.current).toMatchObject({ data: { n: 2 }, error: null });
});

it('forgets the error of another url on the way back', async () => {
  fetchMock.mockImplementation((url) => (url === '/a' ? ok() : fail()));
  const { result, rerender } = poll('/a');
  await waitFor(() => expect(result.current.data).toEqual({ n: 1 }));
  rerender({ url: '/b' });
  await waitFor(() => expect(result.current.error).toBe('boom'));

  fetchMock.mockImplementation(() => new Promise<Response>(() => {}));
  rerender({ url: '/a' });
  expect(result.current.error).toBeNull();
  // Nor does /b show its old error while it is being asked again.
  rerender({ url: '/b' });
  expect(result.current.error).toBeNull();
});

it('keeps showing a repeated failure of the same url while it is polled again', async () => {
  fetchMock.mockImplementation(fail);
  const { result } = poll('/a');
  await waitFor(() => expect(result.current.error).toBe('boom'));
  fetchMock.mockImplementation(() => new Promise<Response>(() => {}));
  await act(async () => requestRefresh());
  expect(result.current.error).toBe('boom');
});
