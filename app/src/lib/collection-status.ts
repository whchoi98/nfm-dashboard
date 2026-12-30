'use client';
// Freshness of the collector's data as reported by /api/status. Imported by the browser:
// types only from server modules, so the AWS SDK stays out of the bundle.
import type { CycleStats } from './types';
import { usePolling, type Polling } from './use-polling';

export interface StatusPayload {
  cycleTs: string | null;
  stats: CycleStats | null;
  /** Seconds since cycleTs by the server clock; the browser clock may be wrong. */
  ageSeconds: number | null;
}

/** Three 5-minute collection cycles. */
export const STALE_SECONDS = 900;

export const isStale = (s: StatusPayload): boolean =>
  s.ageSeconds === null || s.ageSeconds > STALE_SECONDS;

/** Before the first cycle the data is neither late nor broken: there is none yet. */
export const neverCollected = (p: Pick<Polling<StatusPayload>, 'data' | 'error'>): boolean =>
  !p.error && p.data !== null && p.data.cycleTs === null;

export function useCollectionStatus(enabled = true): Polling<StatusPayload> {
  return usePolling<StatusPayload>('/api/status', 30000, enabled);
}
