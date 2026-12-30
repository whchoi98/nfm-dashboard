'use client';
// Page-wide refresh signal and in-flight request count, shared by the Topbar and usePolling.
import { useSyncExternalStore } from 'react';

const refreshListeners = new Set<() => void>();
const pendingListeners = new Set<() => void>();
let pending = 0;

/** Asks every mounted, active poller to fetch again. */
export function requestRefresh(): void {
  refreshListeners.forEach((cb) => cb());
}

export function onRefresh(cb: () => void): () => void {
  refreshListeners.add(cb);
  return () => {
    refreshListeners.delete(cb);
  };
}

const setPending = (next: number) => {
  pending = next;
  pendingListeners.forEach((cb) => cb());
};

/** Counts a request as in flight until the returned function is called; extra calls do nothing. */
export function trackRequest(): () => void {
  let done = false;
  setPending(pending + 1);
  return () => {
    if (done) return;
    done = true;
    setPending(pending - 1);
  };
}

const subscribe = (cb: () => void) => {
  pendingListeners.add(cb);
  return () => {
    pendingListeners.delete(cb);
  };
};

export function usePendingRequests(): number {
  return useSyncExternalStore(subscribe, () => pending, () => 0);
}
