import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import { usePolling } from '@/lib/use-polling';
import Topbar from './Topbar';

let pathname = '/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

const CYCLE = new Date('2026-12-30T11:56:00.000Z');
const two = (n: number) => String(n).padStart(2, '0');
// The browser's own time zone, whatever the machine running the test uses.
const HHMM = `${two(CYCLE.getHours())}:${two(CYCLE.getMinutes())}`;
const collected = ko['common.collectedAt']?.replace('{time}', HHMM);

const status = (ageSeconds: number) => () =>
  Promise.resolve(Response.json({ cycleTs: CYCLE.toISOString(), stats: null, ageSeconds }));
const fetchMock = vi.fn<(url: string) => Promise<Response>>();

beforeEach(() => {
  pathname = '/';
  fetchMock.mockReset();
  fetchMock.mockImplementation(status(60));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Other() {
  usePolling('/api/other');
  return null;
}

const renderTopbar = (extra?: React.ReactNode) =>
  render(
    <LanguageProvider initialLang="ko">
      <Topbar />
      {extra}
    </LanguageProvider>,
  );

it('does not show the delay label when the browser clock is 1 h fast but ageSeconds is 60', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CYCLE.getTime() + 3_600_000);
  renderTopbar();
  expect(await screen.findByText(collected)).toBeTruthy();
  expect(screen.queryByText(ko['common.collectionDelayed'])).toBeNull();
});

it('shows 수집 지연 when ageSeconds is 901', async () => {
  fetchMock.mockImplementation(status(901));
  renderTopbar();
  const label = await screen.findByText('수집 지연');
  // Text plus an icon, so the state does not depend on color.
  expect(label.parentElement!.querySelector('svg')).toBeTruthy();
  expect(screen.getByText(collected)).toBeTruthy();
});

it('does not request /api/status on /login', async () => {
  pathname = '/login';
  renderTopbar();
  await act(async () => {});
  expect(fetchMock).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: ko['common.refresh'] })));
  expect(fetchMock).not.toHaveBeenCalled();
});

it('the refresh button refetches pollers and shows progress with aria-busy', async () => {
  renderTopbar(<Other />);
  const button = screen.getByRole('button', { name: ko['common.refresh'] });
  await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('false'));
  expect(button.querySelector('svg')!.classList.contains('animate-spin')).toBe(false);

  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  fetchMock.mockClear();
  fetchMock.mockImplementation(async (url) => {
    await gate;
    return status(60)();
  });
  fireEvent.click(button);
  expect(fetchMock.mock.calls.map(([url]) => url).sort()).toEqual(['/api/other', '/api/status']);
  expect(button.getAttribute('aria-busy')).toBe('true');
  const icon = button.querySelector('svg')!;
  expect(icon.classList.contains('animate-spin')).toBe(true);
  expect(icon.classList.contains('motion-reduce:animate-none')).toBe(true);

  await act(async () => release());
  await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('false'));
});
