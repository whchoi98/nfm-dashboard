'use client';
// Freshness of the collector's data as reported by /api/status.
import type { StatusPayload } from './collection-age';
import { usePolling, type Polling } from './use-polling';

export { isStale, STALE_SECONDS } from './collection-age';
export type { StatusPayload } from './collection-age';

/** Before the first cycle the data is neither late nor broken: there is none yet. */
export const neverCollected = (p: Pick<Polling<StatusPayload>, 'data' | 'error'>): boolean =>
  !p.error && p.data !== null && p.data.cycleTs === null;

export function useCollectionStatus(): Polling<StatusPayload> {
  return usePolling<StatusPayload>('/api/status', 30000);
}
