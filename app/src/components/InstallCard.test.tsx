import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import ko from '@/lib/i18n/translations/ko.json';
import en from '@/lib/i18n/translations/en.json';

const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 Version/18.5 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.5 Safari/605.1.15';

function browser({ ua = CHROME, touch = 0, standalone = false } = {}) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
  Object.defineProperty(navigator, 'maxTouchPoints', { value: touch, configurable: true });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: standalone && query === '(display-mode: standalone)' }));
}

/** What the browser sends when it offers an installation; the user answers with `outcome`. */
function offer(outcome: 'accepted' | 'dismissed' | Promise<'accepted' | 'dismissed'> = 'accepted') {
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: vi.fn(async () => {}),
    userChoice: Promise.resolve(outcome).then((o) => ({ outcome: o })),
  });
  act(() => { window.dispatchEvent(event); });
  return event;
}

// The offer is kept in a module, so each test starts with a new one.
let card: React.ReactElement;
beforeEach(async () => {
  vi.resetModules();
  const [{ LanguageProvider }, { default: InstallCard }] = await Promise.all([
    import('@/lib/i18n/LanguageContext'), import('./InstallCard')]);
  card = <LanguageProvider><InstallCard /></LanguageProvider>;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const button = () => screen.queryByRole('button', { name: ko['pwa.install'] });
const state = () => screen.getByTestId('install-state').textContent;

it('offers a button when the browser can install the app', async () => {
  browser();
  render(card);
  const event = offer();
  expect(event.defaultPrevented).toBe(true); // no banner of the browser
  await act(async () => { fireEvent.click(button()!); });
  expect(event.prompt).toHaveBeenCalledTimes(1);
  expect(button()).toBeNull();
  expect(state()).toBe(ko['pwa.installed']);
});

it('keeps an offer that came before the settings were opened', () => {
  browser();
  offer();
  render(card);
  expect(button()).toBeTruthy();
});

it('takes the button away after a refusal, because an offer works once', async () => {
  browser();
  render(card);
  offer('dismissed');
  await act(async () => { fireEvent.click(button()!); });
  expect(button()).toBeNull();
  expect(state()).toBe(ko['pwa.unavailable']);
  offer();
  expect(button()).toBeTruthy();
});

it('asks once when the button is pressed twice, and keeps an offer that came meanwhile', async () => {
  browser();
  render(card);
  let answer!: (outcome: 'dismissed') => void;
  const first = offer(new Promise((resolve) => { answer = resolve; }));
  await act(async () => { fireEvent.click(button()!); fireEvent.click(button()!); });
  expect(first.prompt).toHaveBeenCalledTimes(1);
  const second = offer();
  await act(async () => { answer('dismissed'); });
  await act(async () => { fireEvent.click(button()!); });
  expect(second.prompt).toHaveBeenCalledTimes(1);
});

it('takes the button away when the browser refuses to ask', async () => {
  browser();
  render(card);
  offer().prompt.mockRejectedValue(new DOMException('no user gesture', 'NotAllowedError'));
  await act(async () => { fireEvent.click(button()!); });
  expect(state()).toBe(ko['pwa.unavailable']);
});

it.each([['an iPhone', IPHONE, 5], ['an iPad that names itself a Mac', MAC, 5]])(
  'explains the share menu on %s', (_, ua, touch) => {
    browser({ ua, touch });
    render(card);
    expect(state()).toBe(ko['pwa.ios']);
    expect(button()).toBeNull();
  });

it('says so when it runs as the installed app', () => {
  browser({ ua: IPHONE, touch: 5, standalone: true });
  render(card);
  expect(state()).toBe(ko['pwa.installed']);
});

it('says so when the installation ends in the menu of the browser', () => {
  browser();
  render(card);
  offer();
  act(() => { window.dispatchEvent(new Event('appinstalled')); });
  expect(state()).toBe(ko['pwa.installed']);
  expect(button()).toBeNull();
});

it.each([['a browser without an offer', CHROME], ['Safari on a Mac', MAC]])(
  'says that %s does not offer it', (_, ua) => {
    browser({ ua });
    render(card);
    expect(state()).toBe(ko['pwa.unavailable']);
    expect(button()).toBeNull();
  });

it('claims nothing in the HTML of the server, which does not know the browser', () => {
  const html = renderToString(card);
  expect(html).toContain(ko['pwa.title']);
  for (const key of ['pwa.install', 'pwa.installed', 'pwa.ios', 'pwa.unavailable'] as const) {
    expect(html).not.toContain(`>${ko[key]}<`);
  }
});

it('has all texts in English too', () => {
  expect(Object.keys(en).filter((k) => k.startsWith('pwa.')))
    .toEqual(['pwa.title', 'pwa.hint', 'pwa.install', 'pwa.installed', 'pwa.ios', 'pwa.unavailable']);
});
