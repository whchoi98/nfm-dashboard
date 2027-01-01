import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ClusterProvider } from '@/components/ClusterContext';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import { CHAT_ASK_EVENT } from '@/lib/chat-launcher';
import ko from '@/lib/i18n/translations/ko.json';
import MonitorsPage from './page';

type Reply = { data: unknown; error: string | null; loading: boolean };
let reply: Reply;
const asked: (string | null)[] = [];
vi.mock('@/lib/use-polling', () => ({ usePolling: (url: string | null) => { asked.push(url); return reply; } }));

const monitor = (name: string, over: object = {}) =>
  ({ name, nhi: 0, dataTransferred: 1e9, retransmissions: 2, timeouts: 0, spark: [], ...over });

afterEach(cleanup);
const show = (over: Partial<Reply>) => {
  reply = { data: null, error: null, loading: false, ...over };
  render(<LanguageProvider><MonitorsPage /></LanguageProvider>);
};

it('marks a rate only when it is over its threshold', () => {
  show({ data: { monitors: [monitor('calm'), monitor('busy', { retransmissions: 118 })] } });
  const [calm, busy] = screen.getAllByTestId('monitor-card');
  const mark = (card: HTMLElement) => within(card).getByTestId('monitor-chip-retrans');
  expect(mark(calm).textContent).toBe('재전송 2.0/GB');
  expect(mark(calm).querySelector('svg')).toBeNull();
  expect(mark(calm).getAttribute('style')).toBeNull();
  expect(mark(busy).textContent).toBe('재전송 118.0/GB');
  expect(mark(busy).querySelector('svg')).not.toBeNull();
});

it('shows the names of a card in full on hover', () => {
  const name = 'a-monitor-name-of-more-than-sixty-characters-without-any-space';
  show({ data: { monitors: [monitor(name, { cluster: `${name}-cluster` })] } });
  expect(screen.getByTitle(name)).toBeTruthy();
  expect(screen.getByTitle(`${name}-cluster`)).toBeTruthy();
});

it.each([
  ['loading', { loading: true }, 'common.loading'],
  ['failed', { error: 'boom' }, 'common.error'],
  ['empty', { data: { monitors: [] } }, 'monitors.noMonitors'],
] as const)('says %s in its own words', (_, over, key) => {
  show(over);
  expect(screen.getByText(ko[key])).toBeTruthy();
});

it('marks no rate made of fewer than 5 events', () => {
  show({ data: { monitors: [
    monitor('few', { dataTransferred: 20e6, retransmissions: 4, timeouts: 4 }),
    monitor('enough', { dataTransferred: 20e6, retransmissions: 5, timeouts: 5 }),
  ] } });
  const marks = screen.getAllByTestId('monitor-card').map((card) =>
    ['monitor-chip-retrans', 'monitor-chip-timeouts'].map((id) => within(card).getByTestId(id).querySelector('svg') !== null));
  expect(marks).toEqual([[false, false], [true, true]]);
});

it('says what the state of a monitor is about', () => {
  show({ data: { monitors: [monitor('calm')] } });
  const nhi = screen.getByTitle(ko['monitors.nhi']);
  expect(nhi.textContent).toBe('NHI정상');
});

it('asks for the monitors of the chosen cluster', () => {
  window.history.replaceState(null, '', '/monitors?cluster=blue');
  asked.length = 0;
  reply = { data: { monitors: [monitor('calm', { cluster: 'blue' })] }, error: null, loading: false };
  render(<LanguageProvider><ClusterProvider clusters={['blue', 'green']}><MonitorsPage /></ClusterProvider></LanguageProvider>);
  expect(new Set(asked)).toEqual(new Set([null, '/api/monitors?cluster=blue']));
  expect(screen.getByLabelText<HTMLSelectElement>('클러스터').value).toBe('blue');
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

it('opens with the monitors of all clusters, whatever was chosen on another page', () => {
  window.sessionStorage.setItem('nfm-analytics-filters', JSON.stringify({ cluster: 'blue' }));
  asked.length = 0;
  reply = { data: { monitors: [monitor('calm', { cluster: 'blue' })] }, error: null, loading: false };
  render(<LanguageProvider><ClusterProvider clusters={['blue', 'green']}><MonitorsPage /></ClusterProvider></LanguageProvider>);
  expect(asked.at(-1)).toBe('/api/monitors');
  const select = screen.getByLabelText<HTMLSelectElement>('클러스터');
  expect(select.value).toBe('all');
  // A choice made here stays here, and the analysis is about what this page shows.
  const sent = vi.fn();
  window.addEventListener(CHAT_ASK_EVENT, sent);
  fireEvent.click(screen.getByTestId('page-analyze'));
  fireEvent.change(select, { target: { value: 'green' } });
  fireEvent.click(screen.getByTestId('page-analyze'));
  window.removeEventListener(CHAT_ASK_EVENT, sent);
  expect(sent.mock.calls.map(([e]) => (e as CustomEvent).detail.hint.view)).toEqual([{ cluster: 'all' }, { cluster: 'green' }]);
  expect(JSON.parse(window.sessionStorage.getItem('nfm-analytics-filters')!)).toEqual({ cluster: 'blue' });
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

it('says that a monitor has no data instead of 0 B and a normal state', () => {
  show({ data: { monitors: [monitor('silent', { nhi: null, dataTransferred: 0, retransmissions: 0, noData: true })] } });
  const card = screen.getByTestId('monitor-card');
  expect(card.textContent).toContain('최근 1시간 자료 없음');
  expect(card.textContent).not.toMatch(/0 B|정상|\/GB/);
});
