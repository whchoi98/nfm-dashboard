'use client';
import { useSyncExternalStore } from 'react';

/** `lg`: the detail has room beside the map. */
const QUERY = '(min-width: 1024px)';

function subscribe(onChange: () => void) {
  const query = window.matchMedia?.(QUERY);
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
}

/** Whether the detail opens beside the map and not as a sheet over it. */
export const useWide = () =>
  useSyncExternalStore(subscribe, () => window.matchMedia?.(QUERY).matches ?? true, () => true);
