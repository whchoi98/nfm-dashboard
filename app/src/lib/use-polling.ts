'use client';
import { useCallback, useEffect, useState } from 'react';
import { onRefresh, trackRequest } from './refresh-bus';

export interface Polling<T> {
  /** The answer to the current url; null until there is one. */
  data: T | null;
  /** Why the last request for the current url failed; 'outdated' when its answer is older than `maxAgeMs`. */
  error: string | null;
  loading: boolean;
  refresh: () => void;
}

/** An answer, the url it belongs to and when it arrived, on both clocks of the browser. */
interface Held<T> { data: T | null; url: string | null; clock: number; uptime: number }

/**
 * Fetch `url` as JSON on mount and every `ms` milliseconds (default 30s).
 * Each request owns an AbortController, so a response belonging to a
 * superseded url/interval (or an unmounted component) is discarded instead
 * of overwriting the current url's data.
 * `enabled=false` pauses polling entirely (no fetch, no interval) while
 * keeping the current url's data — used by the topology LIVE/pause toggle.
 * `url=null` means "not ready yet": nothing is fetched, `loading` stays true and the
 * previous url's data and error are cleared.
 * Another url's data is never returned: from the first render with a new url,
 * `data` is null and `loading` true until that url answers or fails.
 * requestRefresh() (refresh-bus) refetches every active poller.
 * Only requests started by mount, a url change, enabling or a refresh count as pending;
 * interval polls run in the background.
 * `maxAgeMs` is for a page that shows what is happening now. An answer older than that is a failure
 * like any other: 'outdated', counted from its arrival by the browser's clock, so a sleep counts.
 * A request without an answer is given up when the next one is due, and becoming visible polls at
 * once. Leave it out where an answer may take longer than `ms`: it would never arrive.
 */
export function usePolling<T>(url: string | null, ms = 30000, enabled = true, maxAgeMs?: number): Polling<T> {
  // One state, so that data and its url never disagree.
  const [held, setHeld] = useState<Held<T>>({ data: null, url: null, clock: 0, uptime: 0 });
  const [outdated, setOutdated] = useState<Held<T> | null>(null);
  const [failure, setFailure] = useState<{ error: string | null; url: string | null }>({ error: null, url: null });
  const [loading, setLoading] = useState(true);
  // Bumping this restarts the polling effect (used by refresh()).
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (url === null) {
      setHeld({ data: null, url: null, clock: 0, uptime: 0 });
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
    // The open requests of this run, each with what releases it from the pending count.
    const inFlight = new Map<AbortController, () => void>();
    const giveUp = () => {
      inFlight.forEach((done, ctrl) => {
        ctrl.abort();
        done();
      });
      inFlight.clear();
    };

    const load = async (tracked: boolean) => {
      if (maxAgeMs !== undefined) giveUp();
      const ctrl = new AbortController();
      const done = tracked ? trackRequest() : () => {};
      inFlight.set(ctrl, done);
      try {
        const res = await fetch(url, { cache: 'no-store', signal: ctrl.signal });
        const body = (await res.json()) as T & { error?: string };
        if (ctrl.signal.aborted) return;
        if (!res.ok) {
          setFailure({ error: body?.error ?? `HTTP ${res.status}`, url });
        } else {
          setHeld({ data: body, url, clock: Date.now(), uptime: performance.now() });
          setFailure({ error: null, url });
        }
      } catch (e) {
        if (!ctrl.signal.aborted) setFailure({ error: e instanceof Error ? e.message : 'fetch failed', url });
      } finally {
        done();
        inFlight.delete(ctrl);
        if (!ctrl.signal.aborted) setLoading(false);
      }
    };

    let id: ReturnType<typeof setInterval> | undefined;
    const start = (tracked: boolean) => {
      clearInterval(id);
      load(tracked);
      id = setInterval(() => load(false), ms);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') start(false);
    };

    setLoading(true);
    start(true);
    const offRefresh = onRefresh(() => setTick((t) => t + 1));
    if (maxAgeMs !== undefined) document.addEventListener('visibilitychange', onVisible);
    return () => {
      giveUp();
      clearInterval(id);
      offRefresh();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [url, ms, tick, enabled, maxAgeMs]);

  useEffect(() => {
    if (maxAgeMs === undefined || held.data === null) return;
    // Timers and performance.now() may stand still during a sleep, and Date.now() can be set back.
    const check = () => {
      if (Math.max(Date.now() - held.clock, performance.now() - held.uptime) > maxAgeMs) setOutdated(held);
    };
    const id = setInterval(check, 1000);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', check);
    };
  }, [held, maxAgeMs]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // The effect clears after paint; mask here so that no render shows the old target.
  if (url === null) return { data: null, error: null, loading, refresh };
  // Compared here too: the effect runs only after the first render with a new url.
  const current = held.url === url;
  const error = (failure.url === url ? failure.error : null) ?? (current && outdated === held ? 'outdated' : null);
  return {
    data: current ? held.data : null,
    error,
    loading: loading || (enabled && !current && error === null),
    refresh,
  };
}
