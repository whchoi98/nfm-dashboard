import { describe, expect, it } from 'vitest';
import type { MapCard, TopologyMap } from '@/lib/topology-map/build';
import { findCard, findCards } from './focus-param';

const m = (bytes: number) => ({ bytes, retransmissions: 0, timeouts: 0 });
const card = (id: string, name: string, box: Partial<MapCard['box']>, members: string[] = [], bytes = 1): MapCard => ({
  id, name, box: { kind: 'namespace', name: null, cluster: null, ...box }, memberCount: members.length,
  members: members.map((member) => ({ name: member, metrics: m(1) })), metrics: m(bytes), inside: m(0) });

const cart = card('ns:demo/shop/cart', 'cart', { name: 'shop' }, ['cart-7d9f8b6c5d-x2k4p']);
const cartDb = card('ns:demo/shop/cart-db', 'cart-db', { name: 'shop' }, ['cart-db-0']);
const quietApi = card('ns:demo/blog/api', 'api', { name: 'blog' }, [], 10);
const busyApi = card('ns:demo/shop/api', 'api', { name: 'shop' }, [], 1000);
const nodes = card('node:az-a', 'az-a', { kind: 'nodes' }, ['i-0000000000000001a']);
const s3 = card('out:AMAZON_S3', 'AMAZON_S3', { kind: 'outside' }, ['10.0.0.9']);
const map: TopologyMap = { windowSeconds: 3600, cards: [quietApi, busyApi, cart, cartDb, nodes, s3], links: [] };

describe('findCard', () => {
  it('finds namespace/service, whatever the case', () => {
    expect(findCard(map, 'shop/cart')).toBe(cart);
    expect(findCard(map, ' SHOP/Cart-DB ')).toBe(cartDb);
    expect(findCard(map, 'blog/api')).toBe(quietApi);
  });

  it('finds the card that holds a pod, an instance or an address', () => {
    expect(findCard(map, 'cart-7d9f8b6c5d-x2k4p')).toBe(cart);
    expect(findCard(map, 'shop/cart-7d9f8b6c5d-x2k4p')).toBe(cart);
    expect(findCard(map, 'i-0000000000000001a')).toBe(nodes);
    expect(findCard(map, '10.0.0.9')).toBe(s3);
  });

  it('finds a pod that is not among the listed members by its workload', () => {
    expect(findCard(map, 'shop/cart-db-7')).toBe(cartDb);
    expect(findCard(map, 'cart-5c6b7d8f9g-zzxx4')).toBe(cart);
  });

  it('finds a name with its cluster in that cluster only', () => {
    const api = (cluster: string, bytes: number) => card(`ns:${cluster}/shop/api`, 'api', { name: 'shop', cluster }, ['api-0'], bytes);
    const [one, two] = [api('eks-one', 10), api('eks-two', 1000)];
    const both: TopologyMap = { ...map, cards: [one, two] };
    expect(findCard(both, 'shop/api')).toBe(two);
    expect(findCard(both, 'shop/api@eks-one')).toBe(one);
    expect(findCard(both, 'Shop/api-0@EKS-one')).toBe(one);
    expect(findCard(both, 'shop/api@eks-three')).toBeNull();
  });

  it('takes the card with the most traffic when a name is in several namespaces', () => {
    expect(findCard(map, 'api')).toBe(busyApi);
  });

  it('gives null for a name that is not on the map, not the next best card', () => {
    // A deep link to shop/car must not open shop/cart.
    for (const query of ['', '  ', 'shop/car', 'data/cart', 'nope', 'i-0000000000000001b', 'shop/']) {
      expect(findCard(map, query)).toBeNull();
    }
  });

  it('finds a part of a name only when asked, and an exact name first', () => {
    const typed = (query: string) => findCard(map, query, { partial: true, label: (c) => (c === s3 ? 'Amazon S3' : c.name) });
    expect(typed('car')).toBe(cart);
    expect(typed('cart-d')).toBe(cartDb);
    expect(typed('cart')).toBe(cart);
    expect(typed('amazon s3')).toBe(s3);
    expect(typed('0000001a')).toBe(nodes);
    expect(typed('nope')).toBeNull();
    expect(typed(' ')).toBeNull();
  });

  it('an ID never opens the card of another cluster', () => {
    const two = card('ns:two/shop/cart', 'cart', { name: 'shop', cluster: 'two' });
    const unknown = card('ns:/shop/cart', 'cart', { name: 'shop' });
    expect(findCard({ ...map, cards: [two] }, 'ns:one/shop/cart')).toBeNull();
    expect(findCard({ ...map, cards: [two, unknown] }, 'ns:one/shop/cart')).toBe(unknown);
    expect(findCard({ ...map, cards: [two] }, 'ns:/shop/cart')).toBe(two);
  });

  it('finds a card by its ID, and by its name when the ID has another cluster now', () => {
    expect(findCard(map, 'ns:demo/shop/cart')).toBe(cart);
    expect(findCard(map, 'node:az-a')).toBe(nodes);
    expect(findCard(map, 'ns:/shop/cart')).toBe(cart);
    expect(findCard(map, 'ns:demo/shop/car')).toBeNull();
  });
});

describe('findCards', () => {
  it('gives every card of the name, the one with the most traffic first', () => {
    const other = card('ns:two/shop/cart', 'cart', { name: 'shop', cluster: 'two' }, ['cart-0'], 5);
    const both = { ...map, cards: [...map.cards, other] };
    expect(findCards(both, 'shop/cart')).toEqual([other, cart]);
    expect(findCards(both, 'ns:two/shop/cart')).toEqual([other]);
    expect(findCards(both, 'api')).toEqual([busyApi, quietApi]);
    expect(findCards(both, 'nope')).toEqual([]);
  });
});
