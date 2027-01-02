import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ClusterProvider } from '@/components/ClusterContext';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import { stubReactFlowDom } from '@/components/topology/map/reactflow-jsdom';
import { requestRefresh } from '@/lib/refresh-bus';
import type { MapCard, MapLink, MapMetrics, TopologyMap } from '@/lib/topology-map/build';
import TopologyPage from './page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const m = (bytes: number, retransmissions = 0, timeouts = 0): MapMetrics => ({ bytes, retransmissions, timeouts });
const card = (id: string, name: string, box: Partial<MapCard['box']>, members: string[] = []): MapCard => ({
  id, name, box: { kind: 'namespace', name: null, cluster: null, ...box },
  members: members.map((member) => ({ name: member, metrics: m(1e6) })), memberCount: members.length,
  metrics: m(1e9), inside: m(0) });
const link = (a: MapCard, b: MapCard, metrics: MapMetrics): MapLink => ({
  id: `${a.id}|${b.id}`, a: a.id, b: b.id, metrics, categories: ['INTRA_AZ'], ports: [], topEdge: 'edge-1' });

const api = card('ns:demo/checkout/api', 'api', { name: 'checkout' }, ['api-7d9f8b6c5d-x2k4p']);
const web = card('ns:demo/checkout/web', 'web', { name: 'checkout' });
const cron = card('ns:demo/checkout/cron', 'cron', { name: 'checkout' });
const postgres = card('ns:demo/data/postgres', 'postgres', { name: 'data' });
const nodes = card('node:az-a', 'az-a', { kind: 'nodes' }, ['i-0000000000000001a']);
const quiet = Array.from({ length: 22 }, (_, i) => card(`ns:demo/team/svc-${i}`, `svc-${i}`, { name: 'team' }));

const critical = link(api, postgres, m(1e9, 13));
const fresh = link(cron, postgres, m(1e9, 0, 7));
const full: TopologyMap = {
  windowSeconds: 3600,
  cards: [api, web, postgres, nodes, ...quiet],
  links: [critical, link(api, web, m(5e9)), ...quiet.map((q) => link(postgres, q, m(2e9)))],
};
const empty: TopologyMap = { windowSeconds: 3600, cards: [], links: [] };

/** What the map API answers next, and every url that was asked for. */
let answer: () => Response | Promise<Response>;
let asked: string[];
const json = (body: unknown, status = 200) => Response.json(body, { status });
const mapUrls = () => asked.filter((u) => u.startsWith('/api/topology/map'));
/** The refresh of the top bar: every open poll asks again. */
const pollAgain = () => act(() => requestRefresh());

beforeEach(() => {
  stubReactFlowDom();
  asked = [];
  answer = () => json(full);
  window.history.replaceState(null, '', '/topology');
  window.sessionStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(url);
    if (url.startsWith('/api/topology/map')) return answer();
    return json({ nodes: [{ id: 'a', kind: 'pod', label: 'a', namespace: 'checkout' }], edges: [], generatedAt: '' });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = async (search = '', lang: 'ko' | 'en' = 'ko', clusters: string[] = []) => {
  window.history.replaceState(null, '', `/topology${search}`);
  render(<LanguageProvider initialLang={lang}><ClusterProvider clusters={clusters}><TopologyPage /></ClusterProvider></LanguageProvider>);
  await waitFor(() => expect(mapUrls()).not.toEqual([]));
};
const ready = () => screen.findByTestId('topology-map');
const cardOf = (c: MapCard) => document.querySelector<HTMLButtonElement>(`button[data-card="${c.id}"]`);
const detail = () => screen.queryByTestId('map-detail');
const drawnLinks = () => document.querySelectorAll('[data-link]').length;

describe('the map', () => {
  it('draws the cards of the last hour and lists the connections to check', async () => {
    await open();
    await ready();
    expect(mapUrls()).toEqual(['/api/topology/map?buckets=12']);
    expect(cardOf(api)).toBeTruthy();
    expect(within(screen.getByTestId('map-problems')).getAllByRole('button', { pressed: false })).toHaveLength(1);
    expect(detail()).toBeNull();
  });

  it('shows a placeholder until the first answer', async () => {
    answer = () => new Promise(() => {});
    await open();
    expect(screen.getByTestId('map-loading')).toBeTruthy();
    expect(screen.queryByTestId('topology-map')).toBeNull();
  });

  it('counts what each view button draws', async () => {
    await open();
    await ready();
    const button = (name: string) => screen.getByRole('button', { name });
    // 24 links: the 20 largest and the critical one beyond them.
    expect(button('주요 21').getAttribute('aria-pressed')).toBe('true');
    expect(drawnLinks()).toBe(21);
    fireEvent.click(button('문제만 1'));
    expect(drawnLinks()).toBe(1);
    fireEvent.click(button('전체 24'));
    expect(drawnLinks()).toBe(24);
  });

  it('judges again with other thresholds, without another read', async () => {
    await open();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '자세한 설정' }));
    fireEvent.change(screen.getByLabelText('위험'), { target: { value: '20' } });
    expect(screen.getByTestId('map-problems').textContent).toContain('! 주의 api, postgres');
    fireEvent.change(screen.getByLabelText('주의'), { target: { value: '15' } });
    expect(screen.getByText('기준을 넘은 연결이 없습니다')).toBeTruthy();
    // An emptied field must not turn everything red.
    fireEvent.change(screen.getByLabelText('주의'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('위험'), { target: { value: '' } });
    expect(within(screen.getByTestId('map-problems')).getAllByRole('button', { pressed: false })).toHaveLength(1);
    expect(mapUrls()).toHaveLength(1);
  });
});

describe('selecting', () => {
  it('a card opens its detail, Esc closes it', async () => {
    await open();
    await ready();
    fireEvent.click(cardOf(api)!);
    expect(within(detail()!).getByRole('heading', { level: 2 }).textContent).toBe('api');
    expect(cardOf(api)!.dataset.active).toBe('true');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(detail()).toBeNull();
    expect(cardOf(api)!.dataset.active).toBeUndefined();
  });

  it('an item of the list selects the link and its two cards', async () => {
    await open();
    await ready();
    fireEvent.click(within(screen.getByTestId('map-problems')).getByRole('button', { pressed: false }));
    expect(within(detail()!).getByRole('heading', { level: 2 }).textContent).toBe('api, postgres');
    expect([api, postgres, web].map((c) => cardOf(c)!.dataset.active)).toEqual(['true', 'true', 'false']);
  });
});

describe('a poll', () => {
  it('moves no card: new ones wait for the button, a listed new problem places them', async () => {
    await open();
    await ready();
    const place = () => cardOf(postgres)!.closest<HTMLElement>('.react-flow__node')!.style.transform;
    const before = place();
    answer = () => json({ ...full, cards: [...full.cards, cron], links: [...full.links, fresh] });
    pollAgain();
    const button = await screen.findByRole('button', { name: '새 대상 1개' });
    expect(place()).toBe(before);
    expect(cardOf(cron)).toBeNull();
    // Its problem is listed before it has a place.
    const items = within(screen.getByTestId('map-problems')).getAllByRole('button', { pressed: false });
    expect(items.map((i) => i.textContent)).toEqual([
      expect.stringContaining('api, postgres'), expect.stringContaining('cron, postgres')]);
    fireEvent.click(items[1]);
    expect(cardOf(cron)!.dataset.active).toBe('true');
    expect(button.isConnected).toBe(false);
  });

  it('keeps a gone card and says so', async () => {
    await open();
    await ready();
    answer = () => json({ ...full, cards: full.cards.filter((c) => c !== web), links: [critical] });
    pollAgain();
    await waitFor(() => expect(cardOf(web)!.textContent).toContain('이번 기간에 통신 없음'));
  });

  it('that fails keeps the map and shows when it was read', async () => {
    await open();
    await ready();
    answer = () => json({ error: 'internal error' }, 500);
    pollAgain();
    const notice = await screen.findByText(/^갱신하지 못했습니다\. \d\d:\d\d에 조회한 지도입니다\.$/);
    expect(cardOf(api)).toBeTruthy();
    answer = () => json(full);
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(notice.isConnected).toBe(false));
  });

  it('that fails from the start offers another try', async () => {
    answer = () => json({ error: 'internal error' }, 500);
    await open();
    const retry = await screen.findByRole('button', { name: '다시 시도' });
    expect(screen.queryByTestId('topology-map')).toBeNull();
    answer = () => json(full);
    fireEvent.click(retry);
    await ready();
  });
});

describe('the filters', () => {
  it('start from what another page chose, and are kept for the next one', async () => {
    window.sessionStorage.setItem('nfm-analytics-filters', JSON.stringify({ range: '3h', namespace: 'checkout', category: 'INTER_AZ' }));
    await open();
    await ready();
    expect(mapUrls()).toEqual(['/api/topology/map?buckets=36&namespace=checkout&category=INTER_AZ']);
    fireEvent.change(screen.getByLabelText('기간'), { target: { value: '24h' } });
    await waitFor(() => expect(mapUrls().at(-1)).toContain('buckets=288'));
    expect(JSON.parse(window.sessionStorage.getItem('nfm-analytics-filters')!)).toMatchObject({ range: '24h', namespace: 'checkout' });
    // The category is under the detailed settings, which are open while it is set.
    expect((screen.getByLabelText('범주') as HTMLSelectElement).value).toBe('INTER_AZ');
  });

  it('can be reset when nothing is left', async () => {
    answer = () => json(empty);
    await open('?namespace=blog');
    expect(await screen.findByText('이 조건의 흐름이 없습니다')).toBeTruthy();
    answer = () => json(full);
    fireEvent.click(within(screen.getByTestId('map-empty')).getByRole('button', { name: '필터 초기화' }));
    await ready();
    expect(mapUrls().at(-1)).toBe('/api/topology/map?buckets=12');
  });
});

describe('?focus= and the search', () => {
  it.each([
    ['a namespace and service', 'checkout/api', api],
    ['a pod', 'api-7d9f8b6c5d-x2k4p', api],
    ['an instance ID', 'i-0000000000000001a', nodes],
  ])('selects the card of %s', async (_, query, expected) => {
    await open(`?focus=${encodeURIComponent(query)}`);
    await ready();
    await waitFor(() => expect(cardOf(expected)!.getAttribute('aria-pressed')).toBe('true'));
  });

  it('says when the name is not on the map, and offers to reset filters that may hide it', async () => {
    await open('?focus=blog%2Fgone&namespace=checkout');
    await ready();
    expect(screen.getByText('지도에서 찾을 수 없습니다: blog/gone')).toBeTruthy();
    expect(detail()).toBeNull();
    const blog = card('ns:demo/blog/gone', 'gone', { name: 'blog' });
    answer = () => json({ ...full, cards: [...full.cards, blog] });
    fireEvent.click(within(screen.getByTestId('map-not-found')).getByRole('button', { name: '필터 초기화' }));
    await waitFor(() => expect(cardOf(blog)?.getAttribute('aria-pressed')).toBe('true'));
    expect(screen.queryByTestId('map-not-found')).toBeNull();
  });

  it('does not fight a selection that was made since', async () => {
    await open('?focus=checkout%2Fcron');
    await ready();
    fireEvent.click(cardOf(web)!);
    expect(screen.queryByTestId('map-not-found')).toBeNull();
    answer = () => json({ ...full, cards: [...full.cards, cron] });
    pollAgain();
    await screen.findByRole('button', { name: '새 대상 1개' });
    expect(cardOf(web)!.getAttribute('aria-pressed')).toBe('true');
  });

  it('the search takes a part of a name', async () => {
    await open();
    await ready();
    const field = screen.getByLabelText('검색');
    fireEvent.change(field, { target: { value: 'postg' } });
    fireEvent.submit(field.closest('form')!);
    expect(cardOf(postgres)!.getAttribute('aria-pressed')).toBe('true');
    fireEvent.change(field, { target: { value: 'nothing' } });
    fireEvent.submit(field.closest('form')!);
    expect(screen.getByText('지도에서 찾을 수 없습니다: nothing')).toBeTruthy();
  });
});

it('keeps the matrix view, which reads its own data', async () => {
  await open();
  await ready();
  expect(asked.filter((u) => u === '/api/topology')).toHaveLength(1); // the namespace choices
  fireEvent.click(screen.getByTestId('topology-view-matrix'));
  expect(screen.queryByTestId('topology-map')).toBeNull();
  expect(screen.getByLabelText('집계 수준')).toBeTruthy();
  expect(screen.getByLabelText('클러스터')).toBeTruthy();
  fireEvent.click(screen.getByTestId('topology-view-map'));
  await ready();
});

it('shows one cluster in the map and in the matrix, and both share the choice', async () => {
  await open('?cluster=blue', 'ko', ['blue', 'green']);
  await ready();
  expect(new Set(mapUrls())).toEqual(new Set(['/api/topology/map?buckets=12&cluster=blue']));
  fireEvent.click(screen.getByTestId('topology-view-matrix'));
  const choice = () => screen.getByLabelText<HTMLSelectElement>('클러스터');
  expect(choice().value).toBe('blue');
  fireEvent.click(screen.getByTestId('topology-matrix-mode-health'));
  await waitFor(() => expect(asked.at(-1)).toMatch(/^\/api\/flows\?bucket=.*&limit=1000&cluster=blue$/));
  fireEvent.change(choice(), { target: { value: '' } });
  await waitFor(() => expect(asked.at(-1)).toMatch(/^\/api\/flows\?bucket=.*&limit=1000$/));
  fireEvent.change(choice(), { target: { value: 'green' } });
  fireEvent.click(screen.getByTestId('topology-view-map'));
  await waitFor(() => expect(mapUrls().at(-1)).toBe('/api/topology/map?buckets=12&cluster=green'));
  expect(choice().value).toBe('green');
});
