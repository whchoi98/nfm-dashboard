import { describe, expect, it } from 'vitest';
import type { MapCard, MapLink, MapMetrics, TopologyMap } from './build';
import { cardStatus, DEFAULT_RATES, judge, linksToDraw, linkWidth, minBytesFor, problemLinks } from './view';

const thresholds = { warn: 5, danger: 10, minBytes: 10e6 };
const m = (bytes: number, retransmissions = 0, timeouts = 0): MapMetrics => ({ bytes, retransmissions, timeouts });
const link = (a: string, b: string, metrics: MapMetrics): MapLink => ({
  id: `${a}|${b}`, a, b, metrics, categories: ['INTRA_AZ'], ports: [], topEdge: 'h' });
const card = (id: string, metrics = m(0), inside = m(0)): MapCard => ({
  id, box: { kind: 'namespace', name: 'shop', cluster: null }, name: id, members: [], memberCount: 0, metrics, inside });
const mapOf = (links: MapLink[]): TopologyMap => ({ windowSeconds: 3600, cards: [], links });

/** 30 healthy links, the larger the index the more bytes, and two small problems beyond the top 20. */
const big = Array.from({ length: 30 }, (_, i) => link(`s${i}`, 'db', m(1e9 + i * 1e6)));
const bad = link('cart', 'redis', m(20e6, 5));
const worse = link('cart', 'web', m(20e6, 0, 5));
const all = mapOf([...big, bad, worse]);
const draw = (over: Partial<Parameters<typeof linksToDraw>[1]> = {}, map = all) =>
  linksToDraw(map, { filter: 'main', metric: 'bytes', thresholds, selected: null, ...over });

it('starts from the rates of the other pages', () => {
  expect(DEFAULT_RATES).toEqual({ warn: 5, danger: 10 });
});

describe('judge', () => {
  it('warns at 5 per GB and is critical at 10, for timeouts like retransmissions', () => {
    expect(judge(m(1e9, 4), thresholds)).toEqual({ status: 'ok', worst: 'retransmissions', perGb: 4, excluded: false });
    expect(judge(m(1e9, 5), thresholds).status).toBe('warn');
    expect(judge(m(1e9, 10), thresholds).status).toBe('danger');
    expect(judge(m(1e9, 2, 10), thresholds)).toEqual({ status: 'danger', worst: 'timeouts', perGb: 10, excluded: false });
    expect(judge(m(1e9, 0, 5), thresholds).status).toBe('warn');
    expect(judge(m(1e9), thresholds)).toEqual({ status: 'ok', worst: null, perGb: 0, excluded: false });
  });

  it('leaves a problem out under the minimum traffic', () => {
    expect(judge(m(9e6, 900), thresholds)).toMatchObject({ status: 'ok', excluded: true });
    expect(judge(m(10e6, 5), thresholds)).toMatchObject({ status: 'danger', excluded: false });
    // A quiet link without events was not left out of anything.
    expect(judge(m(9e6), thresholds).excluded).toBe(false);
  });

  it('leaves a problem out under 5 events of one kind', () => {
    expect(judge(m(20e6, 4), thresholds)).toMatchObject({ status: 'ok', perGb: 200, excluded: true });
    expect(judge(m(20e6, 4, 4), thresholds)).toMatchObject({ status: 'ok', excluded: true });
    expect(judge(m(20e6, 5), thresholds)).toMatchObject({ status: 'danger', excluded: false });
    // Few events at a harmless rate were not left out of anything.
    expect(judge(m(1e9, 4), thresholds).excluded).toBe(false);
  });

  it('counts events when no bytes were recorded, and never divides by zero', () => {
    expect(judge(m(0, 2, 3), thresholds)).toMatchObject({ status: 'ok', excluded: true });
    expect(judge(m(0, 2, 5), thresholds)).toEqual({ status: 'warn', worst: 'timeouts', perGb: null, excluded: false });
    expect(judge(m(0, 4), thresholds)).toEqual({ status: 'ok', worst: 'retransmissions', perGb: null, excluded: true });
    expect(judge(m(0), thresholds)).toEqual({ status: 'ok', worst: null, perGb: null, excluded: false });
  });
});

it('grows the minimum traffic with windows over an hour', () => {
  expect(minBytesFor(900)).toBe(10e6);
  expect(minBytesFor(3600)).toBe(10e6);
  expect(minBytesFor(86400)).toBe(240e6);
});

describe('problemLinks', () => {
  it('sorts critical, then warning, then by rate, and counts what was left out', () => {
    const map = mapOf([
      link('a', 'b', m(1e9, 6)), link('c', 'd', m(1e9, 40)), link('e', 'f', m(1e9, 9)),
      link('g', 'h', m(0, 9)), link('i', 'j', m(1e6, 9)), link('k', 'l', m(1e9)),
    ]);
    const { links, excluded } = problemLinks(map, thresholds);
    expect(links.map((l) => l.id)).toEqual(['c|d', 'e|f', 'a|b', 'g|h']);
    expect(links[0]).toMatchObject({ status: 'danger', perGb: 40, worst: 'retransmissions' });
    expect(excluded).toBe(1);
  });
});

describe('linksToDraw', () => {
  it('draws the 20 largest links and every problem beyond them, each once', () => {
    const ids = draw().map((l) => l.id);
    expect(ids).toHaveLength(22);
    expect(new Set(ids).size).toBe(22);
    expect(ids).toContain(bad.id);
    expect(ids).toContain(worse.id);
    expect(ids).not.toContain('s9|db');
    expect(ids).toContain('s10|db');
  });

  it('takes the top 20 of the chosen metric', () => {
    const map = mapOf([...big.map((l, i) => ({ ...l, metrics: m(l.metrics.bytes, 0, i < 20 ? 1 : 0) }))]);
    expect(draw({ metric: 'timeouts' }, map).map((l) => l.id)).toContain('s0|db');
    expect(draw({}, map).map((l) => l.id)).not.toContain('s0|db');
  });

  it('fills the top 20 with no link that has none of the chosen metric', () => {
    const map = mapOf([...big, link('cart', 'mail', m(2e9, 3))]);
    expect(draw({ metric: 'retransmissions' }, map).map((l) => l.id)).toEqual(['cart|mail']);
  });

  it('draws only problems, or everything', () => {
    expect(draw({ filter: 'problems' }).map((l) => l.id)).toEqual([bad.id, worse.id]);
    expect(draw({ filter: 'all' })).toHaveLength(32);
  });

  it('draws every link of the selected card whatever the button says', () => {
    const ids = draw({ filter: 'problems', selected: { kind: 'card', id: 'db' } }).map((l) => l.id);
    expect(ids).toHaveLength(32);
    expect(draw({ filter: 'problems', selected: { kind: 'link', id: 's0|db' } }).map((l) => l.id))
      .toEqual(['s0|db', bad.id, worse.id]);
  });
});

it('draws lines of 1 to 6 px, problems of at least 2', () => {
  expect(linkWidth(0, 100, 'ok')).toBe(1);
  expect(linkWidth(100, 100, 'ok')).toBe(6);
  expect(linkWidth(25, 100, 'ok')).toBe(3.5);
  expect(linkWidth(1, 10000, 'warn')).toBe(2);
  expect(linkWidth(0, 0, 'ok')).toBe(1);
  expect(linkWidth(0, 0, 'danger')).toBe(2);
});

describe('cardStatus', () => {
  const links = problemLinks(mapOf([link('cart', 'redis', m(1e9, 6))]), thresholds).links;

  it('takes the worst of its links', () => {
    expect(cardStatus(card('cart', m(100e9, 6)), links, thresholds)).toBe('warn');
    expect(cardStatus(card('web'), links, thresholds)).toBe('ok');
  });

  it('includes the card total, with the traffic inside it', () => {
    expect(cardStatus(card('cart', m(1e9, 20)), links, thresholds)).toBe('danger');
    expect(cardStatus(card('web', m(0.5e9), m(0.5e9, 6)), [], thresholds)).toBe('warn');
  });
});
