import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useAnalyticsFilters } from './useAnalyticsFilters';
import { useClusterChoice } from './useClusterChoice';

const KEY = 'nfm-analytics-filters';
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }));

const stored = () => JSON.parse(window.sessionStorage.getItem(KEY) ?? '{}');
beforeEach(() => {
  window.history.replaceState(null, '', '/alerts');
  window.sessionStorage.clear();
});
afterEach(cleanup);

it('has the cluster of the address before the one of the session, and saves it for the other pages', () => {
  window.sessionStorage.setItem(KEY, JSON.stringify({ range: '24h', cluster: 'blue' }));
  expect(renderHook(() => useClusterChoice()).result.current).toMatchObject({ cluster: 'blue', ready: true });
  cleanup();
  window.history.replaceState(null, '', '/alerts?cluster=green');
  expect(renderHook(() => useClusterChoice()).result.current.cluster).toBe('green');
  expect(stored()).toEqual({ range: '24h', cluster: 'green' });
});

it('is not ready on the first render, which knows neither', () => {
  window.sessionStorage.setItem(KEY, JSON.stringify({ cluster: 'blue' }));
  const seen: [string, boolean][] = [];
  renderHook(() => {
    const { cluster, ready } = useClusterChoice();
    seen.push([cluster, ready]);
  });
  expect(seen[0]).toEqual(['all', false]);
  expect(seen.at(-1)).toEqual(['blue', true]);
});

it('writes a choice to the session and the address, and takes "all" out of the address', () => {
  window.sessionStorage.setItem(KEY, JSON.stringify({ range: '24h' }));
  window.history.replaceState(null, '', '/alerts?tab=x');
  const { result } = renderHook(() => useClusterChoice());
  act(() => result.current.setCluster('blue'));
  expect(result.current.cluster).toBe('blue');
  expect(stored()).toEqual({ range: '24h', cluster: 'blue' });
  expect(window.location.search).toBe('?tab=x&cluster=blue');
  act(() => result.current.setCluster('all'));
  expect(window.location.search).toBe('?tab=x');
  // The next page of the filter bar starts with it.
  cleanup();
  expect(renderHook(() => useAnalyticsFilters()).result.current.filters).toMatchObject({ range: '24h', cluster: 'all' });
});

it('leaves the other pages alone when the page has a choice of its own', () => {
  const session = { range: '24h', cluster: 'blue' };
  window.sessionStorage.setItem(KEY, JSON.stringify(session));
  const own = () => renderHook(() => useClusterChoice({ shared: false })).result;
  expect(own().current).toMatchObject({ cluster: 'all', ready: true });
  cleanup();
  window.history.replaceState(null, '', '/monitors?cluster=green');
  const result = own();
  expect(result.current.cluster).toBe('green');
  act(() => result.current.setCluster('red'));
  expect([result.current.cluster, window.location.search]).toEqual(['red', '?cluster=red']);
  expect(stored()).toEqual(session);
});
