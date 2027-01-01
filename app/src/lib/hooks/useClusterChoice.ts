'use client';
// The cluster of the shared filters, for the pages that have filters of their own otherwise.
import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_FILTERS } from '../analytics/filters';
import { currentFilters, saveFilters } from './useAnalyticsFilters';

/**
 * Address before session, as in useAnalyticsFilters. Fetch nothing before `ready`. A page that opens with
 * all clusters has a choice of its own (`shared: false`): it takes none from other pages and gives them none.
 */
export function useClusterChoice({ shared = true }: { shared?: boolean } = {}): { cluster: string; setCluster: (cluster: string) => void; ready: boolean } {
  const [state, setState] = useState({ cluster: DEFAULT_FILTERS.cluster, ready: false });

  useEffect(() => {
    const linked = new URLSearchParams(window.location.search).get('cluster');
    if (shared && linked) saveFilters({ cluster: linked });
    setState({ cluster: linked || (shared ? currentFilters() : DEFAULT_FILTERS).cluster, ready: true });
  }, [shared]);

  const setCluster = useCallback((cluster: string) => {
    setState({ cluster, ready: true });
    if (shared) saveFilters({ cluster });
    const url = new URL(window.location.href);
    if (cluster === DEFAULT_FILTERS.cluster) url.searchParams.delete('cluster');
    else url.searchParams.set('cluster', cluster);
    window.history.replaceState(null, '', `${url.pathname}${url.search}`);
  }, [shared]);

  return { ...state, setCluster };
}
