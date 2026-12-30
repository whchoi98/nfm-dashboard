'use client';
// The selected role view. Priority: ?view=, localStorage 'nfm-view', 'network'.
// NOTE: useSearchParams requires a <Suspense> boundary during prerender.
import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { parseHomeView, type HomeView } from '@/lib/analytics/entity-ranking';

const STORAGE_KEY = 'nfm-view';

// Storage access throws when the browser blocks it.
function readStored(): HomeView | null {
  try {
    return parseHomeView(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

export function useHomeView(): { view: HomeView | null; setView: (v: HomeView) => void } {
  const router = useRouter();
  const fromUrl = parseHomeView(useSearchParams().get('view'));
  // The first render uses the URL alone, so server and browser render the same markup.
  const [view, setState] = useState<HomeView | null>(fromUrl);

  useEffect(() => {
    setState(fromUrl ?? readStored() ?? 'network');
  }, [fromUrl]);

  const setView = useCallback(
    (next: HomeView) => {
      setState(next);
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // Not saved (private mode/quota) — the URL still carries the choice.
      }
      const query = new URLSearchParams(window.location.search);
      query.set('view', next);
      router.replace(`${window.location.pathname}?${query}`, { scroll: false });
    },
    [router],
  );

  return { view, setView };
}
