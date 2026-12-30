import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '@/lib/analytics/attention';
import { attentionHref, networkHref, searchHref, topologyHref } from './links';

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
    expect(topologyHref('shop/cart svc', '1h')).toBe('/topology?focus=shop%2Fcart%20svc&range=1h');
    expect(topologyHref('cart')).toBe('/topology?focus=cart');
    expect(searchHref('10.0.1.5&x')).toBe('/search?q=10.0.1.5%26x');
  });

  it('attentionHref links alarms and monitors; flow items open the panel', () => {
    expect(attentionHref({ ...item, kind: 'alarm', name: 'high' })).toBe('/alerts');
    expect(attentionHref({ ...item, kind: 'monitor', name: 'a b' })).toBe('/monitors/a%20b');
    for (const kind of ['service', 'pod', 'instance', 'ip'] as const) {
      expect(attentionHref({ ...item, kind })).toBeNull();
    }
  });
});
