import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ClusterRow, ClustersPayload } from '@/lib/clusters';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import { SETTINGS_KEY } from '@/lib/settings';
import ClustersPage from './page';

type Reply = { data: ClustersPayload | null; error: string | null; loading: boolean };
let reply: Reply;
let asked: (string | null)[];
vi.mock('@/lib/use-polling', () => ({ usePolling: (url: string | null) => { asked.push(url); return reply; } }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }));

const row = (name: string, over: Partial<ClusterRow> = {}): ClusterRow => ({ name, state: 'ok', critical: 0, warn: 0,
  dataTransferred: 5e9, retransmissions: 1200, timeouts: 3, rtt: 900, nodes: 8, lastSeen: '2026-12-31T12:05:00Z', ...over });
const nothing = { dataTransferred: null, retransmissions: null, timeouts: null, rtt: null, lastSeen: null };
const payload = (clusters: ClusterRow[], over: Partial<ClustersPayload> = {}): ClustersPayload =>
  ({ buckets: 12, clusters, traffic: [], metricsAvailable: true, ...over });

beforeEach(() => { asked = []; });
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/clusters');
  sessionStorage.clear();
  localStorage.clear();
});
const show = (over: Partial<Reply>) => {
  reply = { data: null, error: null, loading: false, ...over };
  render(<LanguageProvider initialLang="ko"><ClustersPage /></LanguageProvider>);
};
const cells = (name: string) => within(screen.getByTestId(`cluster-${name}`)).getAllByRole('cell').map((c) => c.textContent);

it('shows the figures of a cluster and opens its operations home', () => {
  show({ data: payload([row('one', { critical: 2, warn: 3 }), row('two')]) });
  const [name, state, attention, data, retrans, timeouts, rtt, nodes, seen] = cells('one');
  expect([name, state, attention]).toEqual(['one', '정상', '위험 2주의 3']);
  expect([data, retrans, timeouts, rtt, nodes]).toEqual(['5 GB', '1.2K', '3', '900 µs', '8']);
  expect(seen).toMatch(/^\d{2}:\d{2}$/);
  expect(cells('two')[2]).toBe(ko['clusters.attention.none']);
  expect(screen.getByRole('link', { name: 'one' }).getAttribute('href')).toBe('/?cluster=one');
});

it('follows the range, and lists every cluster also when one is selected elsewhere', () => {
  window.history.replaceState(null, '', '/clusters?range=24h&namespace=shop&cluster=two');
  show({ data: payload([row('one')]) });
  expect(asked.at(-1)).toContain('buckets=288');
  expect(asked.at(-1)).not.toContain('cluster=');
  expect(screen.getByRole('link', { name: 'one' }).getAttribute('href')).toBe('/?cluster=one');
});

it('asks with the thresholds of the settings, as the home does', () => {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ retransThreshold: 20, timeoutThreshold: 7, anomalySigma: 4 }));
  show({ data: payload([row('one')]) });
  expect(asked.at(-1)).toBe('/api/clusters?buckets=12&retrans=20&timeout=7&sigma=4');
});

it.each(['late', 'empty', 'uncollected'] as const)('says what %s means', (state) => {
  show({ data: payload([row('one', { state, ...(state === 'late' ? {} : nothing) })]) });
  const text = screen.getByTestId('cluster-one').textContent;
  expect(text).toContain(ko[`clusters.state.${state}`]);
  expect(text).toContain(ko[`clusters.hint.${state}`]);
});

it('has no home and no zero for a cluster that is not collected', () => {
  show({ data: payload([row('other', { state: 'uncollected', nodes: 4, ...nothing })]) });
  expect(screen.queryByRole('link', { name: 'other' })).toBeNull();
  expect(cells('other').slice(2)).toEqual(['—', '—', '—', '—', '—', '4', '—']);
});

it('does not call a cluster without data clear', () => {
  show({ data: payload([row('dark', { state: 'empty', ...nothing }), row('clear')]) });
  expect(cells('dark')[2]).toBe('—');
  // Last in both directions.
  for (let click = 0; click < 2; click++) {
    fireEvent.click(screen.getByTestId('sort-header-attention'));
    expect(screen.getAllByTestId(/^cluster-/).map((r) => r.getAttribute('data-testid'))).toEqual(['cluster-clear', 'cluster-dark']);
  }
});

it('sorts by the values, not by their texts', () => {
  show({ data: payload([row('a', { dataTransferred: 9e6 }), row('b', { dataTransferred: 2e9 }), row('c', nothing)]) });
  fireEvent.click(screen.getByTestId('sort-header-dataTransferred'));
  expect(screen.getAllByTestId(/^cluster-/).map((r) => r.getAttribute('data-testid'))).toEqual(['cluster-b', 'cluster-a', 'cluster-c']);
});

it('says when CloudWatch could not be read', () => {
  show({ data: payload([row('one', nothing)], { metricsAvailable: false }) });
  expect(screen.getByText(ko['home.kpi.unavailable'])).toBeTruthy();
});

it.each([
  ['loading', { loading: true }, 'common.loading'],
  ['failed', { error: 'boom' }, 'common.error'],
  ['empty', { data: payload([]) }, 'clusters.none'],
] as const)('says %s in its own words', (_, over, key) => {
  show(over as Partial<Reply>);
  expect(screen.getAllByText(ko[key]).length).toBeGreaterThan(0);
});
