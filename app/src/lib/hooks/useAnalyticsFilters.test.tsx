import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { DEFAULT_FILTERS, type AnalyticsFilters } from '../analytics/filters';
import { SETTINGS_KEY } from '../settings';
import { useAnalyticsFilters } from './useAnalyticsFilters';

const STORAGE_KEY = 'nfm-analytics-filters';

// The hook writes jsdom's history, which useSearchParams reads back.
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const visit = (href: string) => window.history.replaceState(null, '', href);
const store = (v: object) => window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(v));
const stored = () => JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? '{}');
const saveDefaultRange = (defaultRange: string) =>
  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ defaultRange }));
const query = () => new URLSearchParams(window.location.search);
const mount = (override?: Partial<AnalyticsFilters>) =>
  renderHook(() => useAnalyticsFilters(override)).result;

beforeEach(() => {
  visit('/network');
  window.sessionStorage.clear();
  window.localStorage.clear();
});

it('applies a saved set atomically, clearing deep link overrides without losing the active tab', () => {
  visit('/insights?ns=old&tab=dns&metric=TIMEOUTS');
  const result = mount({ namespace: 'old' });
  const preset = { range: '24h', namespace: 'shop', cluster: 'blue', category: 'all' } as const;
  const replace = vi.spyOn(history, 'replaceState');
  act(() => result.current.applyFilters(preset));
  expect(replace).toHaveBeenCalledTimes(1);
  replace.mockRestore();
  expect(query().has('ns')).toBe(false);
  expect(query().get('tab')).toBe('dns');
  expect(stored()).toEqual({ ...preset, metric: 'TIMEOUTS' });
  expect(result.current.filters).toEqual(stored());
});
afterEach(cleanup);

it('priority is override > URL > sessionStorage > settings.defaultRange > DEFAULT_FILTERS', () => {
  saveDefaultRange('7d');
  store({ range: '24h', namespace: 'stored', category: 'INTER_AZ' });
  visit('/network?range=3h&namespace=url');
  const all = mount({ namespace: 'override' }).current.filters;
  expect(all).toEqual({ ...DEFAULT_FILTERS, range: '3h', namespace: 'override', category: 'INTER_AZ' });
  cleanup();

  expect(mount({ range: '15m' }).current.filters.range).toBe('15m');
  cleanup();

  visit('/network');
  window.sessionStorage.clear();
  store({ range: '24h' });
  expect(mount().current.filters.range).toBe('24h');
  cleanup();

  window.sessionStorage.clear();
  expect(mount().current.filters.range).toBe('7d');
  cleanup();

  window.sessionStorage.clear();
  window.localStorage.clear();
  expect(mount().current.filters).toEqual(DEFAULT_FILTERS);
});

it('is not ready on the first render and ready after mount', () => {
  store({ range: '24h' });
  visit('/network?namespace=shop');
  const renders: { ready: boolean; filters: AnalyticsFilters }[] = [];
  renderHook(() => {
    const r = useAnalyticsFilters();
    renders.push(r);
    return r;
  });
  // Only the URL is known to both server and browser.
  expect(renders[0].ready).toBe(false);
  expect(renders[0].filters).toEqual({ ...DEFAULT_FILTERS, namespace: 'shop' });
  const last = renders[renders.length - 1];
  expect(last.ready).toBe(true);
  expect(last.filters.range).toBe('24h');
});

it('persists filters that came from the URL, so the next menu keeps them', () => {
  visit('/network?range=24h');
  mount({ namespace: 'shop' });
  cleanup();

  visit('/cost');
  const { filters } = mount().current;
  expect(filters.range).toBe('24h');
  expect(filters.namespace).toBe('shop');
});

it('a range nobody chose keeps following settings.defaultRange', () => {
  const first = mount();
  act(() => first.current.setFilter('namespace', 'shop'));
  // Not in the url either, or a reload would turn it into a choice.
  expect(query().get('range')).toBeNull();
  cleanup();

  visit('/cost');
  saveDefaultRange('7d');
  expect(mount().current.filters.range).toBe('7d');
});

it('two setFilter calls in one tick both apply', () => {
  const result = mount();
  act(() => {
    result.current.setFilter('range', '24h');
    result.current.setFilter('namespace', 'shop');
  });
  expect(result.current.filters).toMatchObject({ range: '24h', namespace: 'shop' });
  expect(stored()).toMatchObject({ range: '24h', namespace: 'shop' });
  expect(query().get('range')).toBe('24h');
  expect(query().get('namespace')).toBe('shop');
});

it('setFilter wins over the override after mount', () => {
  visit('/network?ns=foo');
  const { result, rerender } = renderHook(() => useAnalyticsFilters({ namespace: 'foo' }));
  act(() => result.current.setFilter('namespace', 'bar'));
  rerender();
  expect(result.current.filters.namespace).toBe('bar');
});

it('setFilter and resetFilters remove ?ns= and keep other params such as ?tab=', () => {
  visit('/network?ns=foo&tab=movers');
  const result = mount({ namespace: 'foo' });
  act(() => result.current.setFilter('range', '24h'));
  expect(query().get('ns')).toBeNull();
  expect(query().get('tab')).toBe('movers');

  visit('/network?ns=foo&tab=movers&range=24h&namespace=foo&category=INTER_AZ');
  act(() => result.current.resetFilters());
  expect(query().get('tab')).toBe('movers');
  for (const k of ['ns', 'range', 'namespace', 'category']) expect(query().get(k)).toBeNull();
});

it('resetFilters goes back to settings.defaultRange, not 1h', () => {
  saveDefaultRange('7d');
  store({ range: '24h', namespace: 'shop', category: 'INTER_AZ' });
  const result = mount();
  expect(result.current.isDefault).toBe(false);
  act(() => result.current.resetFilters());
  expect(result.current.filters).toEqual({ ...DEFAULT_FILTERS, range: '7d' });
  expect(result.current.isDefault).toBe(true);
  cleanup();
  expect(mount().current.filters.range).toBe('7d');
});

it('the cluster is a filter like the others: saved, in the URL and cleared by a reset', () => {
  store({ cluster: 'eks-a' });
  visit('/network?tab=movers');
  const result = mount();
  expect(result.current.filters.cluster).toBe('eks-a');
  expect(result.current.isDefault).toBe(false);
  act(() => result.current.setFilter('cluster', 'eks-b'));
  expect(query().get('cluster')).toBe('eks-b');
  act(() => result.current.resetFilters());
  expect(result.current.filters.cluster).toBe('all');
  expect(result.current.isDefault).toBe(true);
  expect(query().get('cluster')).toBeNull();
  expect(stored()).not.toHaveProperty('cluster');
});

it('isDefault does not look at the metric, which no page applies', () => {
  store({ metric: 'TIMEOUTS' });
  const result = mount();
  expect(result.current.isDefault).toBe(true);
  act(() => result.current.setFilter('category', 'INTER_AZ'));
  expect(result.current.isDefault).toBe(false);
});

it.each(['{bad', 'null', '"text"'])('corrupted sessionStorage (%s) falls back to the defaults', (raw) => {
  window.sessionStorage.setItem(STORAGE_KEY, raw);
  const result = mount();
  expect(result.current.ready).toBe(true);
  expect(result.current.filters).toEqual(DEFAULT_FILTERS);
});

it('an invalid value does not hide a valid one from a lower layer', () => {
  store({ range: '24h', category: 'INTER_AZ' });
  visit('/network?range=2y&category=abc');
  expect(mount().current.filters).toMatchObject({ range: '24h', category: 'INTER_AZ' });
});
