import { describe, expect, it } from 'vitest';
import { textWidth } from '../fit-text';
import { CARD_H, CARD_W, layoutMap, nameLines, type Rect } from './layout';
import type { MapCard } from './build';

type In = Pick<MapCard, 'id' | 'box' | 'name'>;
const ns = (namespace: string | null, name: string, cluster: string | null = 'demo'): In => ({
  id: `ns:${cluster ?? ''}/${namespace ?? ''}/${name}`, name,
  box: { kind: 'namespace', name: namespace, cluster } });
const out = (name: string): In => ({ id: `out:${name}`, name, box: { kind: 'outside', name: null, cluster: null } });
const node = (az: string): In => ({ id: `node:${az}`, name: az, box: { kind: 'nodes', name: null, cluster: null } });

const many = (count: number): In[] => Array.from({ length: count }, (_, i) => {
  if (i % 9 === 4) return out(`vpc:vpc-${i}`);
  if (i % 17 === 5) return node(`az-${i}`);
  return ns(`team-${i % (1 + Math.floor(count / 4))}`, `svc-${i}`);
});

/** The live sizes: one namespace of 11, ten of 1 to 3, 6 outside and 2 AZs of nodes. */
const live: In[] = [
  ...Array.from({ length: 11 }, (_, i) => ns('checkout', `svc-${i}`)),
  ...[3, 3, 2, 2, 1, 1, 1, 1, 1, 1].flatMap((n, b) =>
    Array.from({ length: n }, (_, i) => ns(`team-${b}`, `svc-${i}`))),
  ...['AMAZON_S3', 'AMAZON_DYNAMODB', 'vpc:vpc-b', 'INTER_REGION', 'ip', 'unclassified'].map(out),
  node('az-a'), node('az-b'),
];

const overlap = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const within = (inner: Rect, outer: Rect) =>
  inner.x >= outer.x && inner.y >= outer.y
  && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

describe('layoutMap', () => {
  it('gives the same places for every order of the input', () => {
    const expected = layoutMap(live);
    for (const cards of [[...live].reverse(), [...live.slice(17), ...live.slice(0, 17)]]) {
      expect(layoutMap(cards)).toEqual(expected);
    }
  });

  it.each([1, 5, 35, 80])('puts %i cards into their boxes without overlap', (count) => {
    const cards = many(count);
    const layout = layoutMap(cards);
    expect(layout.cards.size).toBe(count);
    const rects = [...layout.cards.values()];
    rects.forEach((a, i) => {
      expect(a).toMatchObject({ w: CARD_W, h: CARD_H });
      for (const b of rects.slice(i + 1)) expect(overlap(a, b)).toBe(false);
    });
    layout.boxes.forEach((a, i) => {
      for (const b of layout.boxes.slice(i + 1)) expect(overlap(a, b)).toBe(false);
      expect(within(a, { x: 0, y: 0, w: layout.width, h: layout.height })).toBe(true);
    });
    for (const card of cards) {
      const box = layout.boxes.find((b) => b.kind === card.box.kind && b.name === card.box.name)!;
      expect(within(layout.cards.get(card.id)!, box)).toBe(true);
    }
  });

  it('puts outside left, nodes right and the namespaces between them', () => {
    const { boxes } = layoutMap(live);
    const left = boxes.find((b) => b.kind === 'outside')!;
    const right = boxes.find((b) => b.kind === 'nodes')!;
    expect(left.x).toBe(0);
    for (const box of boxes.filter((b) => b.kind === 'namespace')) {
      expect(box.x).toBeGreaterThanOrEqual(left.x + left.w);
      expect(box.x + box.w).toBeLessThanOrEqual(right.x);
    }
  });

  it('orders the namespaces by name, kube-* and the unknown one last', () => {
    const { boxes } = layoutMap([ns(null, 'x'), ns('kube-system', 'dns'), ns('zoo', 'a'), ns('app', 'a')]);
    expect(boxes.map((b) => b.name)).toEqual(['app', 'zoo', 'kube-system', null]);
  });

  it('gives a box of more than four cards two columns', () => {
    const columns = (count: number) => new Set([...layoutMap(
      Array.from({ length: count }, (_, i) => ns('shop', `svc-${i}`))).cards.values()].map((r) => r.x)).size;
    expect(columns(4)).toBe(1);
    expect(columns(5)).toBe(2);
  });

  it('keeps the outside and node areas one card wide', () => {
    const layout = layoutMap(Array.from({ length: 6 }, (_, i) => out(`vpc:vpc-${i}`)));
    expect(new Set([...layout.cards.values()].map((r) => r.x)).size).toBe(1);
  });

  it('has no empty box and no empty column without Kubernetes names', () => {
    const layout = layoutMap([out('vpc:vpc-a'), node('az-a')]);
    expect(layout.boxes.map((b) => b.kind)).toEqual(['outside', 'nodes']);
    const [left, right] = layout.boxes;
    expect(right.x - (left.x + left.w)).toBeLessThan(CARD_W);
    expect(layoutMap([])).toEqual({ cards: new Map(), boxes: [], width: 0, height: 0 });
  });

  it('names the cluster of a box only when there are two clusters', () => {
    const one = layoutMap([ns('shop', 'cart'), ns('shop', 'web', null)]);
    expect(one.boxes).toMatchObject([{ name: 'shop', cluster: null }]);
    const two = layoutMap([ns('shop', 'cart'), ns('shop', 'cart', 'blue')]);
    expect(two.boxes.map((b) => [b.name, b.cluster])).toEqual([['shop', 'blue'], ['shop', 'demo']]);
    expect(two.cards.size).toBe(2);
  });

  it('leaves room for a second title line where a box names its cluster', () => {
    const space = (cards: In[], card: In) => {
      const { boxes, cards: places } = layoutMap(cards);
      const { x, y } = places.get(card.id)!;
      const box = boxes.find((b) => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h)!;
      return { title: box.titleH, above: y - box.y, below: box.y + box.h - y };
    };
    const [cart, blue, vpc] = [ns('shop', 'cart'), ns('shop', 'cart', 'blue'), out('vpc:vpc-a')];
    const one = space([cart], cart);
    expect(one.above).toBe(one.title);
    const two = space([cart, blue, vpc], blue);
    expect(two.above).toBe(two.title);
    expect(two.title).toBeGreaterThan(one.title);
    expect(two.below).toBe(one.below);
    expect(space([cart, blue, vpc], vpc)).toEqual(one);
    // A workload that only a VPC monitor reports: its cluster is not known, and its box says so.
    const unknown = ns('shop', 'cart', null);
    expect(space([cart, blue, unknown], unknown).title).toBe(two.title);
  });

  it('keeps the live sizes within one screen', () => {
    expect(live).toHaveLength(35);
    const { width, height } = layoutMap(live);
    // The map is 832px wide in a 1440px window and starts at 92% (viewport.ts).
    expect(width).toBeLessThanOrEqual((832 - 26) / 0.92);
    expect(height).toBeLessThanOrEqual(780);
  });
});

describe('nameLines', () => {
  it('keeps a short name on one line', () => {
    expect(nameLines('api')).toEqual(['api']);
  });

  it('splits at a hyphen', () => {
    expect(nameLines('payment-gateway-worker')).toEqual(['payment-', 'gateway-worker']);
  });

  it('splits a name without hyphens where the line is full', () => {
    const name = 'abcdefghijklmnopqrstuvwxy';
    expect(nameLines(name)).toHaveLength(2);
    expect(nameLines(name).join('')).toBe(name);
  });

  it('shortens a long name in the middle', () => {
    const name = 'inventory-reconciliation-scheduler-background-worker-primary';
    expect(name).toHaveLength(60);
    const [first, second] = nameLines(name);
    expect(name.startsWith(first)).toBe(true);
    expect(second.startsWith('…')).toBe(true);
    expect(name.endsWith(second.slice(1))).toBe(true);
    for (const line of [first, second]) expect(textWidth(line)).toBeLessThanOrEqual(CARD_W - 16);
  });

  it('counts a Korean character wider than an ASCII one', () => {
    expect(textWidth('가a')).toBeCloseTo(19.4);
    expect(nameLines('분류되지않은통신의이름입니다')).toHaveLength(2);
  });
});
