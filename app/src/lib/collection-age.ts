// How old the collected data is. Without React, for the server and the browser: types only from
// server modules, so the AWS SDK stays out of the bundle.
import type { CycleStats } from './types';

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
