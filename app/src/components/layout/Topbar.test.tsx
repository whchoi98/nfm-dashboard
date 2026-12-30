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

// Literal, so a missing translation key cannot make the assertions vacuous.
const UNAVAILABLE = '수집 상태 확인 실패';
const failure = () => Promise.resolve(Response.json({ error: 'internal error' }, { status: 500 }));
const clickRefresh = () =>
  act(async () => fireEvent.click(screen.getByRole('button', { name: ko['common.refresh'] })));

it('says the status is unavailable when the first request fails', async () => {
  fetchMock.mockImplementation(failure);
  renderTopbar();
  const label = await screen.findByText(UNAVAILABLE);
  expect(label.parentElement!.querySelector('svg')).toBeTruthy();
  // With no time to show, the words stay visible on narrow screens.
  expect(label.classList.contains('sr-only')).toBe(false);
  expect(screen.queryByText(ko['common.collectionDelayed'])).toBeNull();
});

it.each([60, 901])(
  'replaces the delay state when a request fails after a success (age %i)',
  async (age) => {
    fetchMock.mockImplementation(status(age));
    renderTopbar();
    await screen.findByText(collected);
    expect(screen.queryByText(UNAVAILABLE)).toBeNull();

    fetchMock.mockImplementation(() => Promise.reject(new Error('offline')));
    await clickRefresh();
    expect(screen.getByText(UNAVAILABLE).classList.contains('sr-only')).toBe(true);
    expect(screen.getByText(collected)).toBeTruthy();
    expect(screen.queryByText(ko['common.collectionDelayed'])).toBeNull();
  },
);

it('drops the unavailable label after the next successful response', async () => {
  fetchMock.mockImplementation(failure);
  renderTopbar();
  await screen.findByText(UNAVAILABLE);

  fetchMock.mockImplementation(status(60));
  await clickRefresh();
  expect(await screen.findByText(collected)).toBeTruthy();
  expect(screen.queryByText(UNAVAILABLE)).toBeNull();
});

it('keeps a status region mounted, so a later warning is announced', async () => {
  renderTopbar();
  const region = screen.getByRole('status');
  expect(region.textContent).toBe('');
  await screen.findByText(collected);
  // The collection time stays outside: it must not be announced on every cycle.
  expect(region.textContent).toBe('');

  fetchMock.mockImplementation(failure);
  await clickRefresh();
  expect(screen.getByRole('status')).toBe(region);
  expect(region.textContent).toBe(UNAVAILABLE);
});

it('shows nothing on /login after the status failed on another page', async () => {
  fetchMock.mockImplementation(failure);
  const view = renderTopbar();
  await screen.findByText(UNAVAILABLE);

  pathname = '/login';
  view.rerender(
    <LanguageProvider initialLang="ko">
      <Topbar />
    </LanguageProvider>,
  );
  expect(screen.queryByText(UNAVAILABLE)).toBeNull();
  expect(screen.queryByRole('status')).toBeNull();
});
