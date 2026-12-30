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
