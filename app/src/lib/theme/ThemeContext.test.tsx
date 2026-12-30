// app/src/lib/theme/ThemeContext.test.tsx
import { it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ThemeProvider, useTheme } from './ThemeContext';

// The pre-hydration script is not exported (Next.js restricts layout exports), so
// read it from the source and run it the way the browser would before React mounts.
const layout = readFileSync(path.resolve(__dirname, '../../app/layout.tsx'), 'utf8');
const initScript = layout.match(/const themeInitScript = `([^`]+)`/)![1];
const runInitScript = () => new Function(initScript)();

/** jsdom has no matchMedia; this one lets a test change the OS theme. */
function stubOsTheme(dark: boolean) {
  const listeners = new Set<(e: { matches: boolean }) => void>();
  const query = {
    matches: dark,
    addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: (e: { matches: boolean }) => void) => listeners.delete(fn),
  };
  vi.stubGlobal('matchMedia', () => query);
  return {
    listeners,
    change(next: boolean) {
      query.matches = next;
      act(() => listeners.forEach((fn) => fn({ matches: next })));
    },
  };
}

const isDarkClass = () => document.documentElement.classList.contains('dark');
const renderTheme = () => renderHook(() => useTheme(), { wrapper: ThemeProvider });

beforeEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove('dark');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('uses the OS theme when nothing is saved', () => {
  stubOsTheme(true);
  runInitScript();
  const { result } = renderTheme();
  expect(result.current.theme).toBe('dark');
  expect(isDarkClass()).toBe(true);
  expect(localStorage.getItem('nfm-theme')).toBeNull();
});

it.each([
  { saved: 'light', osDark: true },
  { saved: 'dark', osDark: false },
])('uses the saved theme over the OS theme ($saved)', ({ saved, osDark }) => {
  localStorage.setItem('nfm-theme', saved);
  stubOsTheme(osDark);
  runInitScript();
  const { result } = renderTheme();
  expect(result.current.theme).toBe(saved);
  expect(isDarkClass()).toBe(saved === 'dark');
});

it('follows an OS change only while nothing is saved', () => {
  const os = stubOsTheme(false);
  const { result } = renderTheme();
  os.change(true);
  expect(result.current.theme).toBe('dark');
  expect(isDarkClass()).toBe(true);
  os.change(false);
  expect(result.current.theme).toBe('light');
  expect(isDarkClass()).toBe(false);

  localStorage.setItem('nfm-theme', 'light');
  os.change(true);
  expect(result.current.theme).toBe('light');
  expect(isDarkClass()).toBe(false);
});

it('stops listening to the OS theme on unmount', () => {
  const os = stubOsTheme(false);
  const { unmount } = renderTheme();
  expect(os.listeners.size).toBe(1);
  unmount();
  expect(os.listeners.size).toBe(0);
});

it('toggleTheme updates the class, localStorage and context together', () => {
  const { result } = renderTheme();
  act(() => result.current.toggleTheme());
  expect(result.current.theme).toBe('dark');
  expect(isDarkClass()).toBe(true);
  expect(localStorage.getItem('nfm-theme')).toBe('dark');
  act(() => result.current.toggleTheme());
  expect(result.current.theme).toBe('light');
  expect(isDarkClass()).toBe(false);
  expect(localStorage.getItem('nfm-theme')).toBe('light');
});

it('useTheme outside a provider returns light', () => {
  document.documentElement.classList.add('dark');
  const { result } = renderHook(() => useTheme());
  expect(result.current.theme).toBe('light');
  expect(() => result.current.toggleTheme()).not.toThrow();
});

/** Storage that throws on every access, as browsers do when site data is blocked. */
function stubBlockedStorage() {
  const blocked = () => {
    throw new Error('SecurityError');
  };
  vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
}

it('follows the OS theme when storage is blocked', () => {
  const os = stubOsTheme(true);
  stubBlockedStorage();
  runInitScript();
  expect(isDarkClass()).toBe(true);

  const { result } = renderTheme();
  os.change(false);
  expect(result.current.theme).toBe('light');
  expect(isDarkClass()).toBe(false);
});

it('keeps the toggle working when storage is blocked', () => {
  stubBlockedStorage();
  const { result } = renderTheme();
  act(() => result.current.toggleTheme());
  expect(result.current.theme).toBe('dark');
  expect(isDarkClass()).toBe(true);
});

/** The status bar colors in the head, by the OS theme they are for. */
const barColors = () => Object.fromEntries([...document.head.querySelectorAll('meta[name="theme-color"]')]
  .map((m) => [m.getAttribute('media')!.match(/light|dark/)![0], m.getAttribute('content')]));

it('gives the status bar the OS theme until the page has started', () => {
  const html = renderToString(<ThemeProvider>page</ThemeProvider>);
  expect(html).toContain('<meta name="theme-color" media="(prefers-color-scheme: light)" content="#FFFFFF"/>');
  expect(html).toContain('<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#1C1C1C"/>');
});

it('gives the status bar the theme of the page, whatever the OS uses', () => {
  localStorage.setItem('nfm-theme', 'dark');
  const os = stubOsTheme(false);
  runInitScript();
  const { result } = renderTheme();
  expect(barColors()).toEqual({ light: '#1C1C1C', dark: '#1C1C1C' });
  act(() => result.current.toggleTheme());
  expect(barColors()).toEqual({ light: '#FFFFFF', dark: '#FFFFFF' });

  localStorage.clear();
  os.change(true);
  expect(barColors()).toEqual({ light: '#1C1C1C', dark: '#1C1C1C' });
});
