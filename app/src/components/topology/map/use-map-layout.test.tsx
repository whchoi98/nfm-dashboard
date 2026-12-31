// What a poll does to the places of the cards while the page is open.
import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { MapCard, MapLink, TopologyMap } from '@/lib/topology-map/build';
import { useMapLayout } from './use-map-layout';

const m = (bytes: number) => ({ bytes, retransmissions: 0, timeouts: 0 });
const card = (namespace: string, name: string, over: { cluster?: string; pods?: string[] } = {}): MapCard => ({
  id: `ns:${over.cluster ?? ''}/${namespace}/${name}`,
  box: { kind: 'namespace', name: namespace, cluster: over.cluster ?? null },
  name,
  members: (over.pods ?? []).map((pod) => ({ name: pod, metrics: m(1) })),
  memberCount: over.pods?.length ?? 0,
  metrics: m(1e9), inside: m(0),
});
const link = (a: MapCard, b: MapCard): MapLink => ({
  id: `${a.id}|${b.id}`, a: a.id, b: b.id, metrics: m(1e9), categories: ['INTRA_AZ'], ports: [], topEdge: 'e' });
const mapOf = (cards: MapCard[], links: MapLink[] = []): TopologyMap => ({ windowSeconds: 3600, cards, links });

const cart = card('shop', 'cart');
const web = card('shop', 'web');
const db = card('data', 'db');

function open(map: TopologyMap | null, resetKey = '1h') {
  const hook = renderHook(({ map: now, key }) => useMapLayout(now, key), { initialProps: { map, key: resetKey } });
  return {
    now: () => hook.result.current,
    poll: (next: TopologyMap | null, key = '1h') => hook.rerender({ map: next, key }),
    placeOf: (id: string) => hook.result.current.layout?.cards.get(id),
  };
}

describe('useMapLayout', () => {
  it('has nothing to show before the first answer', () => {
    const { now, poll } = open(null);
    expect(now()).toMatchObject({ layout: null, shown: null, fresh: [] });
    poll(mapOf([cart]));
    expect(now().shown!.cards.map((c) => c.id)).toEqual([cart.id]);
  });

  it('keeps every place, and the layout itself, when the same cards come again', () => {
    const { now, poll } = open(mapOf([cart, web, db]));
    const { layout } = now();
    poll(mapOf([{ ...cart, metrics: m(5) }, web, db]));
    expect(now().layout).toBe(layout);
    expect(now().shown!.cards.find((c) => c.id === cart.id)!.metrics.bytes).toBe(5);
    expect(now().gone.size).toBe(0);
  });

  it('leaves a gone card at its place, without its old values', () => {
    const { now, poll, placeOf } = open(mapOf([cart, web, db], [link(cart, db)]));
    const before = [cart, web, db].map((c) => placeOf(c.id));
    poll(mapOf([web, db]));
    expect([cart, web, db].map((c) => placeOf(c.id))).toEqual(before);
    expect([...now().gone]).toEqual([cart.id]);
    const left = now().shown!.cards.find((c) => c.id === cart.id)!;
    expect(left).toMatchObject({ name: 'cart', memberCount: 0, metrics: m(0) });
    expect(now().shown!.links).toEqual([]);
    poll(mapOf([cart, web, db]));
    expect(now().gone.size).toBe(0);
  });

  it('keeps a new card and its links back until they are accepted', () => {
    const { now, poll, placeOf } = open(mapOf([web, db], [link(db, web)]));
    const before = [web, db].map((c) => placeOf(c.id));
    poll(mapOf([cart, web, db], [link(db, web), link(cart, db)]));
    expect(now().fresh).toEqual([cart.id]);
    expect(placeOf(cart.id)).toBeUndefined();
    expect([web, db].map((c) => placeOf(c.id))).toEqual(before);
    expect(now().shown!.links.map((l) => l.id)).toEqual([link(db, web).id]);

    act(() => now().accept());
    expect(now().fresh).toEqual([]);
    expect(placeOf(cart.id)).toBeDefined();
    expect(now().shown!.links).toHaveLength(2);
  });

  it('drops the gone cards when a new one is accepted', () => {
    const { now, poll, placeOf } = open(mapOf([web, db]));
    poll(mapOf([cart, db]));
    act(() => now().accept());
    expect(placeOf(web.id)).toBeUndefined();
    expect(now().gone.size).toBe(0);
  });

  it('places everything anew for another period or filter', () => {
    const { now, poll, placeOf } = open(mapOf([cart, web, db]));
    poll(null, '24h');
    expect(now()).toMatchObject({ layout: null, shown: null });
    poll(mapOf([web]), '24h');
    expect(now().gone.size).toBe(0);
    expect(now().fresh).toEqual([]);
    expect(now().layout!.cards.size).toBe(1);
    expect(placeOf(web.id)).toMatchObject({ x: 8 });
  });
});

describe('a card whose ID changes because more is known about it', () => {
  it('takes over the place when its cluster becomes known', () => {
    const { now, poll, placeOf } = open(mapOf([cart, web, db]));
    const [place, { boxes }] = [placeOf(cart.id), now().layout!];
    const known = card('shop', 'cart', { cluster: 'demo' });
    poll(mapOf([known, web, db]));
    expect(placeOf(known.id)).toEqual(place);
    expect(placeOf(cart.id)).toBeUndefined();
    expect(now().gone.size).toBe(0);
    expect(now().fresh).toEqual([]);
    // The boxes stay the same object: for the view this is no new layout.
    expect(now().layout!.boxes).toBe(boxes);
  });

  it('takes over the place when its service name appears, through a pod of both', () => {
    const worker = card('shop', 'cart-worker', { pods: ['cart-worker-0'] });
    const { now, poll, placeOf } = open(mapOf([worker, web]));
    const place = placeOf(worker.id);
    const service = card('shop', 'jobs', { pods: ['cart-worker-0', 'cart-worker-1'] });
    poll(mapOf([service, web]));
    expect(placeOf(service.id)).toEqual(place);
    expect(now().gone.size).toBe(0);
    expect(now().fresh).toEqual([]);
  });

  it('does not take a place in another namespace, and one place goes to one card', () => {
    const { now, poll } = open(mapOf([cart, web]));
    const elsewhere = card('data', 'cart');
    poll(mapOf([elsewhere, web]));
    expect(now().fresh).toEqual([elsewhere.id]);
    expect([...now().gone]).toEqual([cart.id]);
    const [blue, green] = ['blue', 'green'].map((cluster) => card('shop', 'cart', { cluster }));
    poll(mapOf([blue, green, web]));
    expect(now().fresh).toEqual([green.id]);
    expect(now().gone.size).toBe(0);
  });

  it('tells the new ID of an old one, so that a selection stays', () => {
    const { now, poll } = open(mapOf([cart, web]));
    const known = card('shop', 'cart', { cluster: 'demo' });
    poll(mapOf([known, web]));
    expect(now().idNow(cart.id)).toBe(known.id);
    expect(now().idNow(web.id)).toBe(web.id);
    act(() => now().accept());
    expect(now().idNow(cart.id)).toBe(known.id);
  });
});
