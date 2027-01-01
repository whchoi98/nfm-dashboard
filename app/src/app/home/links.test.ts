import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '@/lib/analytics/attention';
import { attentionHref, networkHref, networkWithFilters, pathsHref, searchHref, topologyHref } from './links';
import { DEFAULT_FILTERS } from '@/lib/analytics/filters';

const item: AttentionItem = {
  key: 'service:shop/cart', name: 'shop/cart', kind: 'service', namespace: 'shop',
  severity: 'warn', magnitude: 1, signals: [],
};

describe('home links', () => {
  it('networkHref uses the parameter names of the shared filters and encodes values', () => {
    expect(networkHref({ namespace: 'a&b', category: 'INTRA_AZ', range: '1h' })).toBe(
      '/network?namespace=a%26b&category=INTRA_AZ&range=1h',
    );
    expect(networkHref({})).toBe('/network');
  });

  it('topologyHref and searchHref encode their value', () => {
    expect(topologyHref('shop/cart svc')).toBe('/topology?focus=shop%2Fcart%20svc');
    expect(topologyHref('cart')).toBe('/topology?focus=cart');
    expect(searchHref('10.0.1.5&x')).toBe('/search?q=10.0.1.5%26x');
  });

  it('pathsHref names the edge', () => {
    expect(pathsHref('ab&c')).toBe('/paths?edge=ab%26c');
  });

  it('attentionHref links alarms and monitors; flow items open the panel', () => {
    expect(attentionHref({ ...item, kind: 'alarm', name: 'high' })).toBe('/alerts');
    expect(attentionHref({ ...item, kind: 'monitor', name: 'a b' })).toBe('/monitors/a%20b');
    for (const kind of ['service', 'pod', 'instance', 'ip'] as const) {
      expect(attentionHref({ ...item, kind })).toBeNull();
    }
  });
});

describe('the cluster of a link', () => {
  it('is the one of the name, else the chosen one', () => {
    expect(topologyHref('shop/cart', 'blue')).toBe('/topology?focus=shop%2Fcart&cluster=blue');
    expect(topologyHref('shop/cart@green', 'blue')).toBe('/topology?focus=shop%2Fcart%40green&cluster=green');
    expect(networkWithFilters({ ...DEFAULT_FILTERS, range: '1h', cluster: 'blue' }, { namespace: 'shop' })).toBe('/network?namespace=shop&range=1h&cluster=blue');
  });

  it('stays open while all clusters are shown: a link must not hide the others afterwards', () => {
    expect(topologyHref('shop/cart@green', 'all')).toBe('/topology?focus=shop%2Fcart%40green');
  });
});

describe('networkWithFilters', () => {
  const filters = { ...DEFAULT_FILTERS, range: '24h' as const, namespace: 'shop' };

  it('keeps the range and the active filters; the row value replaces its own', () => {
    expect(networkWithFilters(filters)).toBe('/network?namespace=shop&range=24h');
    expect(networkWithFilters(filters, { namespace: 'pay' })).toBe('/network?namespace=pay&range=24h');
    expect(networkWithFilters(filters, { category: 'INTER_AZ' }))
      .toBe('/network?namespace=shop&category=INTER_AZ&range=24h');
    expect(networkWithFilters(DEFAULT_FILTERS)).toBe(`/network?range=${DEFAULT_FILTERS.range}`);
  });
});
