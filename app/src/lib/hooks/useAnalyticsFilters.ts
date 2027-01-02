'use client';
// Filter state shared by the analytics pages. Priority per field: override > URL query >
// sessionStorage ('nfm-analytics-filters') > settings.defaultRange > DEFAULT_FILTERS.
// NOTE: useSearchParams requires a <Suspense> boundary during prerender.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  type AnalyticsFilters,
  type SharedFilters,
  SHARED_KEYS,
  DEFAULT_FILTERS,
  parseFilters,
} from '../analytics/filters';
import { CATEGORY_ORDER, type DestCategory } from '../chart-tokens';
import { parseSettings, SETTINGS_KEY } from '../settings';

const STORAGE_KEY = 'nfm-analytics-filters';
const FILTER_KEYS = Object.keys(DEFAULT_FILTERS) as (keyof AnalyticsFilters)[];

/** The valid fields of one layer, so that a bad value never hides the layer below it. */
function validFields(input: unknown): Partial<AnalyticsFilters> {
  const rec = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of FILTER_KEYS) {
    const v = rec[k];
    if (v == null || parseFilters({ [k]: v })[k] !== v) continue;
    if (k === 'category' && v !== 'all' && !CATEGORY_ORDER.includes(v as DestCategory)) continue;
    out[k] = v;
  }
  return out as Partial<AnalyticsFilters>;
}

// Storage access throws when the browser blocks it.
function readStored(): Partial<AnalyticsFilters> {
  try {
    return validFields(JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? 'null'));
  } catch {
    return {};
  }
}

function writeStored(chosen: Partial<AnalyticsFilters>): void {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(chosen));
  } catch {
    // sessionStorage unavailable (private mode/quota) — state still updates.
  }
}

function readDefaultRange(): AnalyticsFilters['range'] {
  try {
    return parseSettings(window.localStorage.getItem(SETTINGS_KEY)).defaultRange;
  } catch {
    return DEFAULT_FILTERS.range;
  }
}

/** What the filters are now, for code outside the pages that show them. */
export const currentFilters = (): AnalyticsFilters => ({ ...DEFAULT_FILTERS, range: readDefaultRange(), ...readStored() });

/** Changes some of the saved filters from such code. */
export const saveFilters = (chosen: Partial<AnalyticsFilters>): void => writeStored({ ...readStored(), ...chosen });

/**
 * `override` (for deep links such as /network?ns=) applies once, at mount.
 * `ready` is false until the saved filters are read; fetch nothing before that.
 */
export function useAnalyticsFilters(override?: Partial<AnalyticsFilters>): {
  filters: AnalyticsFilters;
  setFilter: <K extends keyof AnalyticsFilters>(k: K, v: AnalyticsFilters[K]) => void;
  applyFilters: (values: SharedFilters) => void;
  resetFilters: () => void;
  isDefault: boolean;
  ready: boolean;
} {
  const searchParams = useSearchParams();

  const fromLink = (): Partial<AnalyticsFilters> => {
    const fromUrl: Record<string, unknown> = {};
    for (const k of FILTER_KEYS) fromUrl[k] = searchParams?.get(k);
    return { ...validFields(fromUrl), ...validFields(override) };
  };

  // The first render uses the link alone, so server and browser render the same markup.
  const [state, setState] = useState(() => ({
    filters: { ...DEFAULT_FILTERS, ...fromLink() },
    defaultRange: DEFAULT_FILTERS.range,
    ready: false,
  }));

  // Fields somebody chose (link or control). Only these are saved: a range that came
  // from settings must keep following settings.
  const chosenRef = useRef<Partial<AnalyticsFilters>>({});
  // Updated synchronously, so that two calls in one tick both apply.
  const filtersRef = useRef(state.filters);
  const defaultRangeRef = useRef(state.defaultRange);

  useEffect(() => {
    const defaultRange = readDefaultRange();
    const chosen = { ...readStored(), ...fromLink() };
    const filters = { ...DEFAULT_FILTERS, range: defaultRange, ...chosen };
    chosenRef.current = chosen;
    filtersRef.current = filters;
    defaultRangeRef.current = defaultRange;
    writeStored(chosen);
    setState({ filters, defaultRange, ready: true });
    // Mount only: later URL or override changes do not undo what the user selected.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Start from the current query so unrelated params (e.g. the hub's ?tab=) survive.
  // replaceState, not router.replace, so that the URL changes at once and a second
  // change does not start from the old one. Next keeps useSearchParams in step.
  const replaceQuery = useCallback((edit: (q: URLSearchParams) => void) => {
    const q = new URLSearchParams(window.location.search);
    q.delete('ns'); // a deep link must not override the new selection on reload
    edit(q);
    const qs = q.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
  }, []);

  // Commit a saved set in one render and one URL change. Never query intermediate combinations.
  const applyFilters = useCallback(
    (values: Partial<AnalyticsFilters>) => {
      const filters = { ...filtersRef.current, ...values };
      filtersRef.current = filters;
      chosenRef.current = { ...chosenRef.current, ...values };
      setState((s) => ({ ...s, filters }));
      writeStored(chosenRef.current);
      replaceQuery((q) => {
        for (const [key, val] of Object.entries(chosenRef.current)) q.set(key, String(val));
      });
    },
    [replaceQuery],
  );

  const setFilter = useCallback(
    <K extends keyof AnalyticsFilters>(key: K, value: AnalyticsFilters[K]) => applyFilters({ [key]: value }),
    [applyFilters],
  );

  const resetFilters = useCallback(() => {
    const filters: AnalyticsFilters = {
      ...filtersRef.current,
      range: defaultRangeRef.current,
      cluster: DEFAULT_FILTERS.cluster,
      namespace: DEFAULT_FILTERS.namespace,
      category: DEFAULT_FILTERS.category,
    };
    const chosen = { ...chosenRef.current };
    for (const k of SHARED_KEYS) delete chosen[k];
    filtersRef.current = filters;
    chosenRef.current = chosen;
    setState((s) => ({ ...s, filters }));
    writeStored(chosen);
    replaceQuery((q) => {
      for (const k of SHARED_KEYS) q.delete(k);
    });
  }, [replaceQuery]);

  const { filters, defaultRange, ready } = state;
  const isDefault =
    !ready ||
    (filters.range === defaultRange &&
      filters.cluster === DEFAULT_FILTERS.cluster &&
      filters.namespace === DEFAULT_FILTERS.namespace &&
      filters.category === DEFAULT_FILTERS.category);

  return { filters, setFilter, applyFilters, resetFilters, isDefault, ready };
}
