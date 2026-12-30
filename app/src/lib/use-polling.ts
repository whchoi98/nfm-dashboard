'use client';
import { useCallback, useEffect, useState } from 'react';
import { onRefresh, trackRequest } from './refresh-bus';

export interface Polling<T> {
  /** The answer to the current url; null until there is one. */
  data: T | null;
  /** Why the last request for the current url failed. */
  error: string | null;
  loading: boolean;
  refresh: () => void;
}

/**
 * Fetch `url` as JSON on mount and every `ms` milliseconds (default 30s).
 * Each effect run owns a `cancelled` flag and an AbortController, so a
 * response belonging to a superseded url/interval (or an unmounted
 * component) is discarded instead of overwriting the current url's data.
 * `enabled=false` pauses polling entirely (no fetch, no interval) while
 * keeping the current url's data — used by the topology LIVE/pause toggle.
 * `url=null` means "not ready yet": nothing is fetched, `loading` stays true and the
 * previous url's data and error are cleared.
 * Another url's data is never returned: from the first render with a new url,
 * `data` is null and `loading` true until that url answers or fails.
 * requestRefresh() (refresh-bus) refetches every active poller.
 * Only requests started by mount, a url change, enabling or a refresh count as pending;
 * interval polls run in the background.
 */
export function usePolling<T>(url: string | null, ms = 30000, enabled = true): Polling<T> {
  // One state, so that data and its url never disagree.
  const [held, setHeld] = useState<{ data: T | null; url: string | null }>({ data: null, url: null });
  const [failure, setFailure] = useState<{ error: string | null; url: string | null }>({ error: null, url: null });
  const [loading, setLoading] = useState(true);
  // Bumping this restarts the polling effect (used by refresh()).
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (url === null) {
      setHeld({ data: null, url: null });
      setFailure({ error: null, url: null });
      setLoading(true);
      return;
    }
    if (!enabled) {
      setLoading(false);
      return;
    }
    // Another url's failure is over; a new poll of the same url keeps showing its own.
    setFailure((f) => (f.url === url ? f : { error: null, url }));
    let cancelled = false;
    const ctrl = new AbortController();
    // Requests of this run still counted as pending; cleanup releases them.
    const inFlight = new Set<() => void>();

    const load = async (tracked: boolean) => {
      const done = tracked ? trackRequest() : () => {};
      inFlight.add(done);
      try {
        const res = await fetch(url, { cache: 'no-store', signal: ctrl.signal });
        const body = (await res.json()) as T & { error?: string };
        if (cancelled) return;
        if (!res.ok) {
          setFailure({ error: body?.error ?? `HTTP ${res.status}`, url });
        } else {
          setHeld({ data: body, url });
          setFailure({ error: null, url });
        }
      } catch (e) {
        if (!cancelled) setFailure({ error: e instanceof Error ? e.message : 'fetch failed', url });
      } finally {
        done();
        inFlight.delete(done);
        if (!cancelled) setLoading(false);
      }
    };

    setLoading(true);
    load(true);
    const id = setInterval(() => load(false), ms);
    const offRefresh = onRefresh(() => setTick((t) => t + 1));
    return () => {
      cancelled = true;
      ctrl.abort();
      clearInterval(id);
      offRefresh();
      inFlight.forEach((done) => done());
    };
  }, [url, ms, tick, enabled]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // The effect clears after paint; mask here so that no render shows the old target.
  if (url === null) return { data: null, error: null, loading, refresh };
  // Compared here too: the effect runs only after the first render with a new url.
  const current = held.url === url;
  const error = failure.url === url ? failure.error : null;
  return {
    data: current ? held.data : null,
    error,
    loading: loading || (enabled && !current && error === null),
    refresh,
  };
}
