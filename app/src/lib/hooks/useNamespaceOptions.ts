'use client';
// Namespace choices for the filter controls, taken from the topology snapshot.
import { useMemo } from 'react';
import type { TopologySnapshot } from '../types';
import { usePolling } from '../use-polling';

export function useNamespaceOptions(): string[] {
  const { data } = usePolling<TopologySnapshot>('/api/topology', 5 * 60_000);
  return useMemo(() => {
    const set = new Set<string>();
    for (const n of data?.nodes ?? []) if (n.namespace) set.add(n.namespace);
    return [...set].sort();
  }, [data]);
}
