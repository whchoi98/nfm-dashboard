import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ClusterHours, ClusterRow, ClustersPayload } from '@/lib/clusters';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import { SETTINGS_KEY } from '@/lib/settings';
import ClustersPage from './page';

type Reply = { data: ClustersPayload | null; error: string | null; loading: boolean };
let reply: Reply;
/** The answer about the last seven days. */
let week: { data: ClusterHours | null; error: string | null; loading: boolean };
let asked: (string | null)[];
vi.mock('@/lib/use-polling', () => ({ usePolling: (url: string | null) => { if (url === '/api/clusters/hours') return week; asked.push(url); return reply; } }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }));

const row = (name: string, over: Partial<ClusterRow> = {}): ClusterRow => ({ name, state: 'ok', critical: 0, warn: 0,
  dataTransferred: 5e9, retransmissions: 1200, timeouts: 3, rtt: 900, nodes: 8, lastSeen: '2026-12-31T12:05:00Z', ...over });
const nothing = { dataTransferred: null, retransmissions: null, timeouts: null, rtt: null, lastSeen: null };
const payload = (clusters: ClusterRow[], over: Partial<ClustersPayload> = {}): ClustersPayload =>
  ({ buckets: 12, clusters, traffic: [], metricsAvailable: true, ...over });

beforeEach(() => { asked = []; week = { data: null, error: null, loading: true }; });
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
  expect(within(screen.getByTestId('cluster-one')).getByRole('link', { name: 'one' }).getAttribute('href')).toBe('/?cluster=one');
});

it('follows the range, and lists every cluster also when one is selected elsewhere', () => {
  window.history.replaceState(null, '', '/clusters?range=24h&namespace=shop&cluster=two');
  show({ data: payload([row('one')]) });
  expect(asked.at(-1)).toContain('buckets=288');
  expect(asked.at(-1)).not.toContain('cluster=');
  expect(within(screen.getByTestId('cluster-one')).getByRole('link', { name: 'one' }).getAttribute('href')).toBe('/?cluster=one');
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
  expect(screen.getAllByText(ko['home.kpi.unavailable']).length).toBeGreaterThan(0);
});

it.each([
  ['loading', { loading: true }, 'common.loading'],
  ['failed', { error: 'boom' }, 'common.error'],
  ['empty', { data: payload([]) }, 'clusters.none'],
] as const)('says %s in its own words', (_, over, key) => {
  show(over as Partial<Reply>);
  expect(screen.getAllByText(ko[key]).length).toBeGreaterThan(0);
});

describe('a small chart per cluster', () => {
  const at = ['2026-12-31T11:55:00Z', '2026-12-31T12:00:00Z', '2026-12-31T12:05:00Z'];
  const traffic = [{ label: 'one', points: at.map((t, i) => ({ t, v: [1e6, 5e9, 2e6][i] })) }, { label: 'two', points: [{ t: at[2], v: 3e3 }] }];
  const chart = (name: string) => screen.getByTestId(`traffic-${name}`);

  it('has its own scale, says its highest value and opens the home of the cluster', () => {
    show({ data: payload([row('two'), row('one'), row('none')], { traffic }) });
    expect(screen.getAllByTestId(/^traffic-/).map((c) => c.getAttribute('data-testid'))).toEqual(
      ['traffic-none', 'traffic-one', 'traffic-two']);
    expect(chart('one').textContent).toContain('최대 5 GB');
    expect(chart('two').textContent).toContain('최대 3 KB');
    expect(within(chart('one')).getByRole('link', { name: 'one' }).getAttribute('href')).toBe('/?cluster=one');
  });

  it('says that there is no data, and leaves out a cluster that nobody collects', () => {
    show({ data: payload([row('none'), row('other', { state: 'uncollected', ...nothing })], { traffic: [] }) });
    expect(chart('none').textContent).toContain(ko['clusters.state.empty']);
    expect(screen.queryByTestId('traffic-other')).toBeNull();
  });

  it('says that the values could not be read, and not that no cluster has any', () => {
    show({ data: payload([row('one', nothing)], { traffic: [], metricsAvailable: false }) });
    expect(screen.queryByTestId('traffic-one')).toBeNull();
    expect(screen.getAllByText(ko['home.kpi.unavailable'])).toHaveLength(2);
  });

  it('breaks the line where no cluster has a value', () => {
    const late = '2026-12-31T12:30:00Z';
    show({ data: payload([row('one')], { traffic: [{ label: 'one', points: [...at, late].map((t) => ({ t, v: 1e6 })) }] }) });
    const lines = [...chart('one').querySelectorAll('path[fill=none]')].map((p) => p.getAttribute('d')!.match(/[ML]/g)!.length);
    expect(lines).toEqual([3, 1]);
  });

  it('shows the values of one time in every chart', () => {
    show({ data: payload([row('one'), row('two')], { traffic }) });
    fireEvent.pointerMove(within(chart('one')).getByRole('img'), { clientX: 0 });
    expect(chart('one').textContent).toContain('1 MB');
    expect(chart('two').textContent).toContain('—');
    fireEvent.pointerLeave(within(chart('one')).getByRole('img'));
    expect(chart('one').textContent).toContain('최대 5 GB');
  });
});

describe('the hours of the last seven days', () => {
  const hours = Array.from({ length: 168 }, (_, i) => new Date(Date.parse('2026-12-31T12:00:00Z') - (168 - i) * 3_600_000).toISOString());
  const values = (last: number[]) => [...Array<null>(168 - last.length).fill(null), ...last];
  beforeEach(() => {
    week = { error: null, loading: false, data: { hours, clusters: [
      { name: 'one', retransmissions: values([0, 9, 50, 20_000]), bytes: values([1e9, 1e9, 1e9, 1e9]) },
      { name: 'two', retransmissions: values([]), bytes: values([]) },
    ] } };
  });
  const line = (name: string) => screen.getByTestId(`hours-${name}`);

  it('has a step for each hour, and an hour without data is none of them', () => {
    show({ data: payload([row('one')]) });
    expect([...line('one').querySelectorAll('[data-step]')].map((c) => c.getAttribute('data-step'))).toEqual(['0', '1', '2', '5']);
    expect(line('one').querySelectorAll('[data-empty]')).toHaveLength(1);
    expect(line('two').textContent).toContain(ko['clusters.state.empty']);
    // The highest rate of each cluster in words.
    expect(screen.getByTestId('clusters-hours').textContent).toContain('20K');
  });

  it('says the values of an hour', () => {
    show({ data: payload([row('one')]) });
    fireEvent.pointerOver(line('one').querySelector('[data-step="2"]')!);
    const tip = screen.getByTestId('hours-tip').textContent!;
    for (const text of ['one', '50.0/GB', '1 GB']) expect(tip).toContain(text);
  });

  it('says when they could not be read', () => {
    week = { data: null, error: 'boom', loading: false };
    show({ data: payload([row('one')]) });
    expect(within(screen.getByTestId('clusters-hours')).getByText(ko['common.error'])).toBeTruthy();
  });
});
