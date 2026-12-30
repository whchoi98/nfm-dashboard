'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { TOKENS } from '@/lib/chart-tokens';

export type Theme = 'light' | 'dark';

// The pre-hydration script in app/layout.tsx reads the same key.
const THEME_KEY = 'nfm-theme';

/** The page background, also for the status bar of a phone and the title bar of the installed app. */
const BAR_COLOR: Record<Theme, string> = { light: '#FFFFFF', dark: TOKENS.ink };

const Ctx = createContext<{ theme: Theme; toggleTheme: () => void }>({
  theme: 'light',
  toggleTheme: () => {},
});

const currentTheme = (): Theme =>
  document.documentElement.classList.contains('dark') ? 'dark' : 'light';

// Storage access throws when the browser blocks site data; that counts as nothing saved.
const hasSavedTheme = () => {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === 'dark' || saved === 'light';
  } catch {
    return false;
  }
};

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<Theme>('light');
  const [started, setStarted] = useState(false);

  const apply = useCallback((next: Theme) => {
    document.documentElement.classList.toggle('dark', next === 'dark');
    setTheme(next);
  }, []);

  useEffect(() => {
    // The init script already decided; reading its result keeps the two in agreement.
    setTheme(currentTheme());
    setStarted(true);
    const query = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!query) return;
    const onChange = (e: MediaQueryListEvent) => {
      if (!hasSavedTheme()) apply(e.matches ? 'dark' : 'light');
    };
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [apply]);

  const toggleTheme = useCallback(() => {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    apply(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // Blocked storage: the choice lasts until the next reload.
    }
  }, [apply]);

  const value = useMemo(() => ({ theme, toggleTheme }), [theme, toggleTheme]);
  // React puts these into the head. The server does not know the saved theme, so the bar follows
  // the OS until the page has started and the page from then on.
  const barColor = (os: Theme) => BAR_COLOR[started ? theme : os];
  return (
    <Ctx.Provider value={value}>
      <meta name="theme-color" media="(prefers-color-scheme: light)" content={barColor('light')} />
      <meta name="theme-color" media="(prefers-color-scheme: dark)" content={barColor('dark')} />
      {children}
    </Ctx.Provider>
  );
}

/** Outside a provider this is always light, so charts can render on their own. */
export function useTheme() {
  return useContext(Ctx);
}
