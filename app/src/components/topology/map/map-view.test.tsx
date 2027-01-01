import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import type { MapCard, MapLink, MapMetrics, TopologyMap } from '@/lib/topology-map/build';
import { layoutMap } from '@/lib/topology-map/layout';
import { cardStatus, linksToDraw, problemLinks, type MapMetric } from '@/lib/topology-map/view';
import { stubReactFlowDom } from './reactflow-jsdom';
import TopologyMapView, { type MapLayout } from './TopologyMapView';

const m = (bytes: number, retransmissions = 0, timeouts = 0): MapMetrics => ({ bytes, retransmissions, timeouts });
const card = (id: string, name: string, box: MapCard['box'], over: Partial<MapCard> = {}): MapCard => ({
  id, name, box, members: [], memberCount: 4, metrics: m(2e9), inside: m(0), ...over });
const ns = (namespace: string, name: string, over: Partial<MapCard> = {}) =>
  card(`ns:demo/${namespace}/${name}`, name, { kind: 'namespace', name: namespace, cluster: 'demo' }, over);
const link = (a: MapCard, b: MapCard, metrics: MapMetrics): MapLink => ({
  id: `${a.id}|${b.id}`, a: a.id, b: b.id, metrics, categories: ['INTRA_AZ'], ports: [5432], topEdge: 'edge-1' });

const api = ns('checkout', 'api');
const web = ns('checkout', 'web', { memberCount: 6 });
const cache = ns('checkout', 'session-cache');
const postgres = ns('data', 'postgres');
const longName = ns('data', 'inventory-reconciliation-scheduler-background-worker');
const s3 = card('out:AMAZON_S3', 'AMAZON_S3', { kind: 'outside', name: null, cluster: null }, { memberCount: 12 });
const vpc = card('out:vpc:vpc-0000000000001a2b', 'vpc-0000000000001a2b', { kind: 'outside', name: null, cluster: null });
const node = card('node:az-a', 'az-a', { kind: 'nodes', name: null, cluster: null }, { memberCount: 8 });

const critical = link(api, postgres, m(1e9, 13));
const warning = link(api, web, m(1e9, 0, 6));
const normal = link(web, s3, m(2e9));
const map: TopologyMap = {
  windowSeconds: 3600,
  cards: [api, web, cache, postgres, longName, s3, vpc, node],
  links: [critical, warning, normal],
};
const thresholds = { warn: 5, danger: 10, minBytes: 10e6 };

/** The places of layout.ts with twice the space between the columns, where values find room. */
function roomy(cards: MapCard[]): MapLayout {
  const layout = layoutMap(cards);
  return {
    ...layout,
    width: layout.width * 2,
    cards: new Map([...layout.cards].map(([id, r]) => [id, { ...r, x: r.x * 2 }])),
    boxes: layout.boxes.map((b) => ({ ...b, x: b.x * 2 })),
  };
}

interface Options {
  layout?: (cards: MapCard[]) => MapLayout;
  map?: TopologyMap; metric?: MapMetric; gone?: string[]; lang?: 'ko' | 'en';
  selected?: { kind: 'card' | 'link'; id: string } | null;
}
const onSelect = vi.fn();
function draw({ map: shown = map, metric = 'bytes', gone = [], lang = 'ko', selected = null, layout = layoutMap }: Options = {}) {
  const problems = problemLinks(shown, thresholds).links;
  render(
    <LanguageProvider initialLang={lang}>
      <TopologyMapView
        map={shown}
        layout={layout(shown.cards)}
        links={linksToDraw(shown, { filter: 'all', metric, thresholds, selected })}
        statusOf={(id) => cardStatus(shown.cards.find((c) => c.id === id)!, problems, thresholds)}
        metric={metric}
        selected={selected}
        gone={new Set(gone)}
        onSelect={onSelect}
      />
    </LanguageProvider>,
  );
}
const cardOf = (c: MapCard) => document.querySelector<HTMLButtonElement>(`button[data-card="${c.id}"]`)!;
const linkOf = (l: MapLink) => document.querySelector(`[data-link="${l.id}"]`)!;
const labelOf = (l: MapLink) => document.querySelector(`[data-label="${l.id}"]`);

beforeEach(() => {
  stubReactFlowDom();
  onSelect.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the cards', () => {
  it('are buttons that say name, place, members, value and status', () => {
    draw();
    expect(cardOf(api).getAttribute('aria-label')).toBe('api, checkout, Pod 4, 전송량 2 GB, 위험');
    expect(cardOf(cache).getAttribute('aria-label')).toBe('session-cache, checkout, Pod 4, 전송량 2 GB, 정상');
    expect(cardOf(s3).getAttribute('aria-label')).toBe('Amazon S3, 외부, AWS, IP 12, 전송량 2 GB, 정상');
    expect(cardOf(node).getAttribute('aria-label')).toBe('az-a, EC2 노드, 노드 8, 전송량 2 GB, 정상');
    // Two other VPCs would look the same without the end of their IDs.
    expect(cardOf(vpc).getAttribute('aria-label')).toMatch(/^다른 VPC 1a2b, /);
  });

  it('show the chosen metric, in English too', () => {
    draw({ metric: 'retransmissions', lang: 'en', map: { ...map, cards: [ns('checkout', 'api', { metrics: m(2e9, 13) })], links: [] } });
    expect(cardOf(api).textContent).toContain('Pods 4, 13');
    expect(cardOf(api).getAttribute('aria-label')).toBe('api, checkout, Pods 4, Retransmissions 13, Warning');
  });

  it('have room for the value: no decimals from 100 on', () => {
    draw({ map: { ...map, cards: [ns('checkout', 'api', { metrics: m(273.2e6) }), ns('checkout', 'web', { metrics: m(27.3e6) })], links: [] } });
    expect(cardOf(api).textContent).toContain('Pod 4, 273 MB');
    expect(cardOf(web).textContent).toContain('Pod 4, 27.3 MB');
  });

  it('keep a long name whole for the tooltip and assistive technology', () => {
    draw();
    expect(cardOf(longName).title).toBe(longName.name);
    expect(cardOf(longName).getAttribute('aria-label')).toContain(longName.name);
    expect(cardOf(longName).textContent).toContain('…');
  });

  it('mark a warning with ! and a critical card with !!', () => {
    draw();
    expect(within(cardOf(web)).getByText('!')).toBeTruthy();
    expect(within(cardOf(api)).getByText('!!')).toBeTruthy();
    expect(within(cardOf(cache)).queryByText(/^!+$/)).toBeNull();
  });

  it('say when a card had no traffic in this period', () => {
    draw({ gone: [cache.id] });
    expect(cardOf(cache).textContent).toContain('이번 기간에 통신 없음');
    expect(cardOf(cache).getAttribute('aria-label')).toBe('session-cache, checkout, 이번 기간에 통신 없음');
  });

  it('leave out the number of members when none is known', () => {
    draw({ map: { ...map, cards: [ns('checkout', 'api', { memberCount: 0 })], links: [] } });
    expect(cardOf(api).textContent).toBe('api2 GB');
  });
});

describe('selecting', () => {
  it('a card is a native button, so Enter and Space select it', () => {
    draw();
    expect(cardOf(api).tagName).toBe('BUTTON');
    expect(cardOf(api).tabIndex).toBe(0);
    fireEvent.click(cardOf(api));
    expect(onSelect).toHaveBeenLastCalledWith({ kind: 'card', id: api.id });
  });

  it('reactflow keeps its hands off the keys', () => {
    draw();
    // By default it takes the space bar, and the buttons of the page would not react to it.
    const space = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
    cardOf(api).dispatchEvent(space);
    expect(space.defaultPrevented).toBe(false);
  });

  it('Esc clears the selection, unless another layer took the key', () => {
    draw({ selected: { kind: 'card', id: api.id } });
    const taken = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    taken.preventDefault();
    window.dispatchEvent(taken);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(cardOf(api), { key: 'Escape' });
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it('a line and the empty map can be clicked', () => {
    draw();
    fireEvent.click(linkOf(normal));
    expect(onSelect).toHaveBeenLastCalledWith({ kind: 'link', id: normal.id });
    fireEvent.click(document.querySelector('.react-flow__pane')!);
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it('brings out the selected card, its links and their other ends', () => {
    draw({ selected: { kind: 'card', id: api.id } });
    const active = (list: MapCard[]) => list.map((c) => cardOf(c).dataset.active);
    expect(cardOf(api).getAttribute('aria-pressed')).toBe('true');
    expect(active([api, web, postgres])).toEqual(['true', 'true', 'true']);
    expect(active([cache, longName, s3, vpc, node])).toEqual(Array(5).fill('false'));
    expect([critical, warning, normal].map((l) => linkOf(l).getAttribute('data-active')))
      .toEqual(['true', 'true', 'false']);
  });

  it('brings out a selected link and its two cards', () => {
    draw({ selected: { kind: 'link', id: critical.id } });
    expect([api, postgres, web].map((c) => cardOf(c).dataset.active)).toEqual(['true', 'true', 'false']);
    expect([critical, warning].map((l) => linkOf(l).getAttribute('data-active'))).toEqual(['true', 'false']);
  });

  it('nothing is dimmed without a selection', () => {
    draw();
    expect(document.querySelector('[data-active]')).toBeNull();
  });
});

describe('the lines', () => {
  it('have a value only when they are a problem', () => {
    draw({ layout: roomy });
    expect(labelOf(critical)!.textContent).toBe('!! 13.0');
    expect(labelOf(normal)).toBeNull();
  });

  it('say the number of events when no traffic was recorded', () => {
    const silent = link(api, postgres, m(0, 0, 9));
    draw({ map: { ...map, links: [silent] }, layout: roomy });
    expect(labelOf(silent)!.textContent).toBe('! 9회');
  });

  it('drop the value where it would cover a card', () => {
    // Two neighbours, and cards of another box beside them: nowhere on the line is room for a label.
    const near = link(api, cache, m(1e9, 0, 6));
    draw({ map: { ...map, links: [near] } });
    expect(labelOf(near)).toBeNull();
    expect(linkOf(near)).toBeTruthy();
  });

  it('show the value of a normal line under the pointer or on the selected card', () => {
    draw({ layout: roomy });
    fireEvent.mouseEnter(linkOf(normal).closest('.react-flow__edge')!);
    expect(labelOf(normal)!.textContent).toBe('2 GB');
    fireEvent.mouseLeave(linkOf(normal).closest('.react-flow__edge')!);
    expect(labelOf(normal)).toBeNull();
    cleanup();
    draw({ selected: { kind: 'card', id: s3.id }, layout: roomy });
    expect(labelOf(normal)!.textContent).toBe('2 GB');
    expect(labelOf(critical)).toBeNull();
  });

  it('show the values of a selected card at its peers, where they do not stack up', () => {
    const at = (l: MapLink) => {
      const [, x] = labelOf(l)!.getAttribute('style')!.match(/%\) translate\(([\d.]+)px/)!;
      return Number(x);
    };
    draw({ layout: roomy });
    const middle = at(critical);
    cleanup();
    draw({ selected: { kind: 'card', id: api.id }, layout: roomy });
    expect(at(critical)).toBeGreaterThan(middle);
  });

  it('end in a dot at both cards, except the dimmed ones', () => {
    draw({ selected: { kind: 'card', id: s3.id } });
    expect(document.querySelectorAll('[data-dot]')).toHaveLength(2);
  });

  it('run under the titles of the boxes as under the cards', () => {
    draw();
    const layer = (el: Element | null) => Number(el!.closest<HTMLElement>('[style*="z-index"]')!.style.zIndex);
    const title = screen.getByText('checkout');
    const lines = document.querySelector('.react-flow__edges')!;
    expect(layer(title)).toBeGreaterThan(layer(lines));
  });

  it('do not move and have no arrowhead', () => {
    draw();
    expect(document.querySelector('.react-flow__edge.animated, marker, animate')).toBeNull();
    expect(linkOf(normal).querySelector('path')!.getAttribute('marker-end')).toBeNull();
  });
});

it('names the cluster of a box on a line of its own, and in the label of a card, when there are two', () => {
  const green = card('ns:green/checkout/api', 'api', { kind: 'namespace', name: 'checkout', cluster: 'green-cluster' });
  draw({ map: { ...map, cards: [...map.cards, green] } });
  const line = screen.getByText('green-cluster');
  expect(line.previousElementSibling?.textContent).toBe('checkout');
  expect(cardOf(green).getAttribute('aria-label')).toMatch(/^api, checkout, green-cluster, /);
  expect(cardOf(s3).getAttribute('aria-label')).not.toContain('null');
  cleanup();
  draw();
  expect(screen.queryByText('demo')).toBeNull();
  expect(cardOf(api).getAttribute('aria-label')).not.toContain('demo');
});

it('says of a box that its cluster is not known, where the others name theirs', () => {
  const green = card('ns:green/checkout/api', 'api', { kind: 'namespace', name: 'checkout', cluster: 'green-cluster' });
  const lost = card('ns:/checkout/api', 'api', { kind: 'namespace', name: 'checkout', cluster: null });
  draw({ map: { ...map, cards: [...map.cards, green, lost] } });
  expect(screen.getByText('클러스터 확인 안 됨').previousElementSibling?.textContent).toBe('checkout');
  expect(cardOf(lost).getAttribute('aria-label')).toMatch(/^api, checkout, 클러스터 확인 안 됨, /);
  expect(cardOf(s3).getAttribute('aria-label')).not.toContain('클러스터');
  cleanup();
  draw({ map: { ...map, cards: [...map.cards, lost] } });
  expect(screen.queryByText('클러스터 확인 안 됨')).toBeNull();
});

it('names the boxes and offers zoom and the whole map', () => {
  draw({ lang: 'en' });
  expect(screen.getByText('Outside, AWS')).toBeTruthy();
  expect(screen.getByText('EC2 nodes')).toBeTruthy();
  expect(screen.getByText('checkout')).toBeTruthy();
  for (const name of ['Zoom in', 'Zoom out', 'Show all']) {
    fireEvent.click(screen.getByRole('button', { name }));
  }
});
