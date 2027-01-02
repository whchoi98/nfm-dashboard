import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { CHAT_ASK_EVENT, type ChatAsk } from '@/lib/chat-launcher';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import type { MapCard, MapLink, MapMetrics, TopologyMap } from '@/lib/topology-map/build';
import { cardStatus, judge, problemLinks } from '@/lib/topology-map/view';
import { MapDetail, ProblemList } from './MapPanel';
import { MapLegend } from './MapToolbar';
import type { MapSelection } from './TopologyMapView';

const m = (bytes: number, retransmissions = 0, timeouts = 0): MapMetrics => ({ bytes, retransmissions, timeouts });
const card = (id: string, name: string, box: Partial<MapCard['box']>, over: Partial<MapCard> = {}): MapCard => ({
  id, name, box: { kind: 'namespace', name: null, cluster: null, ...box }, members: [], memberCount: 0,
  metrics: m(1e9), inside: m(0), ...over });
const link = (a: MapCard, b: MapCard, metrics: MapMetrics, over: Partial<MapLink> = {}): MapLink => ({
  id: `${a.id}|${b.id}`, a: a.id, b: b.id, metrics, categories: ['INTRA_AZ'], ports: [], topEdge: 'edge-1', ...over });

const pods = Array.from({ length: 24 }, (_, i) => ({ name: `api-${i}`, metrics: i === 1 ? m(1e9, 20) : m(1e6) }));
const api = card('ns:demo/checkout/api', 'api', { name: 'checkout', cluster: 'demo' }, {
  members: pods, memberCount: 31, metrics: m(2e9, 26, 3), inside: m(120e6, 1) });
const web = card('ns:demo/checkout/web', 'web', { name: 'checkout' });
const postgres = card('ns:demo/data/postgres', 'postgres', { name: 'data' });
const s3 = card('out:AMAZON_S3', 'AMAZON_S3', { kind: 'outside' });
const vpc = card('out:vpc:vpc-0000000000001a2b', 'vpc-0000000000001a2b', { kind: 'outside' });
const others = Array.from({ length: 23 }, (_, i) => card(`ns:demo/team/svc-${i}`, `svc-${i}`, { name: 'team' }));

const critical = link(api, postgres, m(1e9, 13), { ports: [5432, 5433], topEdge: 'edge-9' });
const warning = link(api, web, m(0.75e9, 0, 6));
const toS3 = link(api, s3, m(3e9), { categories: ['AMAZON_S3', 'UNCLASSIFIED'] });
const small = link(postgres, web, m(1e6, 4));
const map: TopologyMap = {
  windowSeconds: 3600,
  cards: [api, web, postgres, s3, vpc, ...others],
  links: [critical, warning, toS3, small, ...others.map((o) => link(api, o, m(1000)))],
};
const thresholds = { warn: 5, danger: 10, minBytes: 10e6 };
const onSelect = vi.fn();

const list = (over: Partial<TopologyMap> = {}, selected: MapSelection | null = null, lang: 'ko' | 'en' = 'ko') => {
  const shown = { ...map, ...over };
  render(
    <LanguageProvider initialLang={lang}>
      <ProblemList
        problems={problemLinks(shown, thresholds)}
        cards={new Map(shown.cards.map((c) => [c.id, c]))}
        selected={selected}
        onSelect={onSelect}
      />
    </LanguageProvider>,
  );
};
function detail(selected: MapSelection, over: Partial<Parameters<typeof MapDetail>[0]> = {}, lang: 'ko' | 'en' = 'ko') {
  const links = map.links.map((l) => ({ ...l, ...judge(l.metrics, thresholds) }));
  render(
    <LanguageProvider initialLang={lang}>
      <MapDetail
        selected={selected}
        cards={new Map(map.cards.map((c) => [c.id, c]))}
        links={links}
        statusOf={(id) => cardStatus(map.cards.find((c) => c.id === id)!, links, thresholds)}
        thresholds={thresholds}
        metric="bytes"
        gone={new Set()}
        filters={{ range: '24h', namespace: 'all', category: 'all', cluster: 'all', metric: 'DATA_TRANSFERRED' }}
        sheet={false}
        onSelect={onSelect}
        onShowMap={vi.fn()}
        {...over}
      />
    </LanguageProvider>,
  );
  return screen.getByTestId('map-detail');
}
const fact = (root: HTMLElement, term: string) => within(root).getByText(term).nextElementSibling?.textContent;

afterEach(() => {
  cleanup();
  onSelect.mockClear();
});

describe('the connections to check', () => {
  it('lists critical ones first, with status, rate and traffic', () => {
    list();
    expect(screen.getByRole('heading').textContent).toBe('확인할 연결 2');
    expect(screen.getAllByRole('listitem').map((b) => b.textContent)).toEqual([
      '!! 위험 api, postgres재전송 13.0/GB, 전송량 1 GB',
      '! 주의 api, web타임아웃 8.0/GB, 전송량 750 MB',
    ]);
    expect(screen.getByText('재전송이나 타임아웃이 5건보다 적거나 전송량이 적어 제외한 연결 1개')).toBeTruthy();
  });

  it('selects the link of a clicked item and marks it', () => {
    list({}, { kind: 'link', id: warning.id });
    const [first, second] = screen.getAllByRole('button').filter((b) => b.hasAttribute('aria-pressed'));
    expect([first, second].map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    fireEvent.click(first);
    expect(onSelect).toHaveBeenCalledWith({ kind: 'link', id: critical.id });
  });

  it('says when nothing is over the thresholds, and still what was left out', () => {
    list({ links: [toS3, small] });
    expect(screen.getByText('기준을 넘은 연결이 없습니다')).toBeTruthy();
    expect(screen.getByText('재전송이나 타임아웃이 5건보다 적거나 전송량이 적어 제외한 연결 1개')).toBeTruthy();
  });

  it('never shows a rate for a link without recorded traffic', () => {
    list({ links: [link(api, postgres, m(0, 2, 6))] });
    expect(screen.getByRole('listitem').textContent)
      .toBe('! 주의 api, postgres전송량 확인 안 됨, 재전송 2회, 타임아웃 6회');
    expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
  });

  it('names the cluster of a connection when the map has several', () => {
    const other = card('ns:blue/checkout/web', 'web', { name: 'checkout', cluster: 'blue' });
    const known = { ...postgres, box: { ...postgres.box, cluster: 'demo' } };
    list({ cards: [api, known, other, s3], links: [critical, link(api, other, m(1e9, 0, 6)), link(s3, other, m(2e9, 30))] });
    expect(screen.getAllByRole('listitem').map((b) => b.textContent)).toEqual([
      '!! 위험 Amazon S3, webblue, 재전송 15.0/GB, 전송량 2 GB',
      '!! 위험 api, postgresdemo, 재전송 13.0/GB, 전송량 1 GB',
      '! 주의 api, webdemo, blue, 타임아웃 6.0/GB, 전송량 1 GB',
    ]);
    cleanup();
    const lost = card('ns:/checkout/web', 'web', { name: 'checkout', cluster: null });
    list({ cards: [api, known, other, lost, s3], links: [link(s3, lost, m(2e9, 30))] });
    expect(screen.getByRole('listitem').textContent).toBe('!! 위험 Amazon S3, web클러스터 확인 안 됨, 재전송 15.0/GB, 전송량 2 GB');
  });

  it('reads as plain English', () => {
    list({}, null, 'en');
    expect(screen.getByRole('heading').textContent).toBe('Connections to check 2');
    expect(screen.getAllByRole('listitem')[0].textContent)
      .toBe('!! Critical api, postgresRetransmissions 13.0/GB, Traffic 1 GB');
  });
});

it('asks the chat with the cluster of a workload when the map has several', () => {
  const blue = card('ns:blue/checkout/api', 'api', { name: 'checkout', cluster: 'blue' });
  const asks: ChatAsk[] = [];
  const listen = (e: Event) => asks.push((e as CustomEvent<ChatAsk>).detail);
  window.addEventListener(CHAT_ASK_EVENT, listen);
  const cards = (list: MapCard[]) => new Map(list.map((c) => [c.id, c]));
  for (const list of [[...map.cards, blue], map.cards]) {
    detail({ kind: 'card', id: api.id }, { cards: cards(list) });
    fireEvent.click(screen.getByRole('button', { name: 'AI에 질문' }));
    cleanup();
  }
  window.removeEventListener(CHAT_ASK_EVENT, listen);
  expect(asks[0].question).toContain('checkout/api@demo');
  expect(asks[1].question).not.toContain('@');
});

describe('the detail of a card', () => {
  const open = () => detail({ kind: 'card', id: api.id });

  it('shows place, status, metrics and the traffic inside', () => {
    const root = open();
    expect(within(root).getByRole('heading', { level: 2 }).textContent).toBe('api');
    expect(root.textContent).toContain('checkout, demo');
    expect(root.textContent).toContain('!! 위험');
    expect(fact(root, '전송량')).toBe('2 GB');
    expect(fact(root, '재전송')).toBe('26회, 13.0/GB');
    expect(fact(root, '타임아웃')).toBe('3회, 1.5/GB');
    expect(fact(root, '내부 통신')).toBe('120 MB, 재전송 1회');
  });

  it('lists 20 peers by value with their status, and the number of the others', () => {
    const peers = within(open()).getByRole('region', { name: '상대 26' });
    const rows = within(peers).getAllByRole('button');
    expect(rows).toHaveLength(20);
    expect(rows.slice(0, 3).map((r) => r.textContent)).toEqual([
      'Amazon S3 외부, AWS3 GB', '!!위험postgres data1 GB', '!주의web checkout750 MB']);
    expect(within(peers).getByText('그 외 6개')).toBeTruthy();
    fireEvent.click(rows[1]);
    expect(onSelect).toHaveBeenCalledWith({ kind: 'link', id: critical.id });
  });

  it('lists 20 pods with traffic and status, and counts those that were not reported one by one', () => {
    const members = within(open()).getByRole('region', { name: '통신이 확인된 Pod 31' });
    const rows = within(members).getAllByRole('listitem');
    expect(rows).toHaveLength(20);
    expect(rows[1].textContent).toBe('!!위험api-11 GB');
    expect(within(members).getByText('그 외 11개')).toBeTruthy();
  });

  it('says why it is not fine when none of its connections is over the thresholds', () => {
    const quiet = [link(api, web, m(9e6, 3)), link(api, postgres, m(9e6, 3))].map((l) => ({ ...l, ...judge(l.metrics, thresholds) }));
    const sum = card(api.id, 'api', { name: 'checkout' }, { metrics: m(18e6, 6) });
    const root = detail({ kind: 'card', id: api.id }, {
      cards: new Map([sum, web, postgres].map((c) => [c.id, c])), links: quiet, statusOf: () => 'danger' });
    expect(root.textContent).toContain('모든 통신을 합하면 기준을 넘습니다: 재전송 333.3/GB');
    cleanup();
    expect(detail({ kind: 'card', id: api.id }).textContent).not.toContain('모든 통신을 합하면');
  });

  it('has the whole ID of another VPC', () => {
    expect(detail({ kind: 'card', id: vpc.id }).textContent).toContain('vpc-0000000000001a2b');
  });

  it('says so when the card had no traffic in this period', () => {
    const root = detail({ kind: 'card', id: web.id }, { gone: new Set([web.id]) });
    expect(root.textContent).toContain('이번 기간에 통신 없음');
    expect(within(root).queryByText('전송량')).toBeNull();
  });

  it('leads to the network page with namespace and range', () => {
    const href = within(open()).getByRole('link', { name: '네트워크 분석' }).getAttribute('href');
    expect(href).toBe('/network?namespace=checkout&category=all&range=24h');
    cleanup();
    expect(within(detail({ kind: 'card', id: s3.id })).getByRole('link', { name: '네트워크 분석' }).getAttribute('href'))
      .toBe('/network?category=all&range=24h');
  });

  it('leads to the network page of the chosen cluster', () => {
    const filters = { range: '24h' as const, namespace: 'all', category: 'all', cluster: 'demo', metric: 'DATA_TRANSFERRED' as const };
    expect(within(detail({ kind: 'card', id: api.id }, { filters })).getByRole('link', { name: '네트워크 분석' }).getAttribute('href'))
      .toBe('/network?namespace=checkout&category=all&range=24h&cluster=demo');
  });
});

describe('the detail of a link', () => {
  const open = () => detail({ kind: 'link', id: critical.id });

  it('shows both ends, category, ports and the three metrics', () => {
    const root = open();
    expect(within(root).getByRole('heading', { level: 2 }).textContent).toBe('api, postgres');
    expect(fact(root, '전송량')).toBe('1 GB');
    expect(fact(root, '재전송')).toBe('13회, 13.0/GB');
    expect(fact(root, '타임아웃')).toBe('0회');
    expect(fact(root, '범주')).toBe('AZ 내부');
    expect(fact(root, '포트')).toBe('5432, 5433');
    fireEvent.click(within(root).getByRole('button', { name: /^postgres/ }));
    expect(onSelect).toHaveBeenCalledWith({ kind: 'card', id: postgres.id });
  });

  it('leads to the path of its largest flow', () => {
    expect(within(open()).getByRole('link', { name: '경로 보기' }).getAttribute('href')).toBe('/paths?edge=edge-9');
  });

  it('says that the traffic is not confirmed instead of a rate', () => {
    const silent = { ...link(api, postgres, m(0, 0, 7)), ...judge(m(0, 0, 7), thresholds) };
    const root = detail({ kind: 'link', id: silent.id }, { links: [silent] });
    expect(fact(root, '전송량')).toBe('전송량 확인 안 됨');
    expect(fact(root, '타임아웃')).toBe('7회');
  });

  it('stays with a note when the link had no traffic any more', () => {
    const root = detail({ kind: 'link', id: critical.id }, { links: [] });
    expect(within(root).getByRole('heading', { level: 2 }).textContent).toBe('api, postgres');
    expect(root.textContent).toContain('이번 기간에 통신 없음');
  });
});

describe('the note on the 15-minute collection', () => {
  const note = '15분마다 5분치만 수집하므로 실제 전송량은 더 많습니다';
  it.each([
    ['S3', { kind: 'card', id: s3.id }, true],
    ['a link with S3 or unclassified traffic', { kind: 'link', id: toS3.id }, true],
    ['a workload', { kind: 'card', id: api.id }, false],
    ['another VPC', { kind: 'card', id: vpc.id }, false],
    ['a link within an AZ', { kind: 'link', id: critical.id }, false],
  ] as const)('%s', (_, selected, expected) => {
    expect(detail(selected).textContent!.includes(note)).toBe(expected);
  });

  it.each(['AMAZON_DYNAMODB', 'INTER_REGION', 'unclassified'])('the card %s', (code) => {
    const c = card(`out:${code}`, code, { kind: 'outside' });
    const root = detail({ kind: 'card', id: c.id }, { cards: new Map([[c.id, c]]), statusOf: () => 'ok' });
    expect(root.textContent).toContain(note);
  });
});

it('fills the chat with a question and sends nothing', () => {
  const asked: string[] = [];
  const hints: unknown[] = [];
  const onAsk = (e: Event) => {
    const { question, hint } = (e as CustomEvent<ChatAsk>).detail;
    asked.push(question);
    hints.push(hint);
  };
  window.addEventListener(CHAT_ASK_EVENT, onAsk);
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  fireEvent.click(within(detail({ kind: 'link', id: critical.id })).getByRole('button', { name: 'AI에 질문' }));
  cleanup();
  fireEvent.click(within(detail({ kind: 'card', id: api.id }, {}, 'en')).getByRole('button', { name: 'Ask AI' }));
  window.removeEventListener(CHAT_ASK_EVENT, onAsk);
  expect(hints).toEqual([{ kind: 'workload', deep: true, focus: expect.arrayContaining([critical.a, critical.b]) },
    { kind: 'workload', deep: true, focus: [api.id] }]);
  expect(asked[0]).toContain('checkout/api, data/postgres');
  expect(asked[0]).toContain('재전송 13.0/GB, 전송량 1 GB');
  expect(asked[0]).toContain('최근 24시간');
  expect(asked[1]).toContain('checkout/api');
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
});

it('the legend names the thresholds in use, without a needless decimal', () => {
  render(<LanguageProvider initialLang="ko"><MapLegend metric="bytes" thresholds={{ ...thresholds, danger: 12.5 }} /></LanguageProvider>);
  expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    '카드 값과 선 굵기: 전송량', '정상', '! 주의 5.0/GB 이상', '!! 위험 12.5/GB 이상']);
});

describe('as a sheet on a narrow screen', () => {
  it('is a dialog that takes the focus, and can be closed for the map', () => {
    const onShowMap = vi.fn();
    const root = detail({ kind: 'card', id: api.id }, { sheet: true, onShowMap });
    expect(root.getAttribute('role')).toBe('dialog');
    expect(document.activeElement).toBe(within(root).getByRole('button', { name: '닫기' }));
    fireEvent.click(within(root).getByRole('button', { name: '지도에서 보기' }));
    expect(onShowMap).toHaveBeenCalled();
    fireEvent.click(within(root).getByRole('button', { name: '닫기' }));
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it('beside the map it is no dialog and leaves the focus where it is', () => {
    const root = detail({ kind: 'card', id: api.id });
    expect(root.getAttribute('role')).not.toBe('dialog');
    expect(document.activeElement).toBe(document.body);
    expect(within(root).queryByRole('button', { name: '지도에서 보기' })).toBeNull();
  });
});
