import { describe, expect, it } from 'vitest';
import { splitCluster, withCluster, withoutCluster } from './cluster-name';

describe('names with their cluster', () => {
  it('puts the cluster behind a name and takes it off again', () => {
    const label = withCluster('kube-system/coredns', 'eks-one');
    expect(label).toBe('kube-system/coredns@eks-one');
    expect(splitCluster(label)).toEqual({ name: 'kube-system/coredns', cluster: 'eks-one' });
  });

  it('leaves a name without a cluster as it is', () => {
    expect(withCluster('shop/cart')).toBe('shop/cart');
    expect(withCluster('shop/cart', null)).toBe('shop/cart');
    expect(splitCluster('10.0.0.1')).toEqual({ name: '10.0.0.1', cluster: null });
  });

  it('takes off only the cluster that is already chosen, also in a pair of names', () => {
    expect(withoutCluster('shop/cart@eks-one', 'eks-one')).toBe('shop/cart');
    expect(withoutCluster('shop/cart@eks-one', 'all')).toBe('shop/cart@eks-one');
    expect(withoutCluster('shop/cart@eks-one-b', 'eks-one')).toBe('shop/cart@eks-one-b');
    expect(withoutCluster('a/b@eks-one ↔ c/d@eks-one', 'eks-one')).toBe('a/b ↔ c/d');
  });
});
