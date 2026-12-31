import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import type { Lang } from '@/lib/i18n/lang';
import type { Release, Releases } from '@/lib/releases';
import { APP_VERSION } from '@/lib/version';
import ReleasesPage from './page';

let query = '';
const push = vi.fn();
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(query),
  useRouter: () => ({ push }),
}));

const release = (version: string, date: string, changes: Release['changes'], intro = ''): Release => ({ version, date, intro, changes });
const RELEASES: Releases = {
  ko: [
    release(APP_VERSION, '2026-12-31', [{ kind: 'added', text: '- 새 화면(`/a`).\n- 다른 기능.' }, { kind: 'fixed', text: '- 오류 수정.' }]),
    release('0.1.0', '2026-07-11', [{ kind: 'removed', text: '- 메뉴 제거.' }], '첫 릴리스.'),
  ],
  en: [release(APP_VERSION, '2026-12-31', [{ kind: 'added', text: '- A new page.' }]), release('0.1.0', '2026-07-11', [])],
};
const fetchMock = vi.fn(() => Promise.resolve(Response.json(RELEASES)));

beforeEach(() => {
  query = '';
  push.mockClear();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = async (lang: Lang = 'ko') => {
  render(<LanguageProvider initialLang={lang}><ReleasesPage /></LanguageProvider>);
  return screen.findByTestId('release');
};

it('opens with the running version, its date and its changes by kind', async () => {
  const shown = await open();
  expect(within(shown).getByRole('heading', { level: 2 }).textContent).toBe(`v${APP_VERSION}`);
  expect(within(shown).getByText('2026. 12. 31.')).toBeTruthy();
  expect(within(shown).getByText('사용 중')).toBeTruthy();
  expect(within(shown).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['추가', '수정']);
  expect(within(shown).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['새 화면(/a).', '다른 기능.', '오류 수정.']);
  expect(within(shown).getByText('/a').tagName).toBe('CODE');
});

it('shows the version of the address and marks it in the list', async () => {
  query = 'v=0.1.0';
  const shown = await open();
  expect(within(shown).getByRole('heading', { level: 2 }).textContent).toBe('v0.1.0');
  expect(within(shown).queryByText('사용 중')).toBeNull();
  expect(shown.textContent).toContain('첫 릴리스.');
  const links = within(screen.getByRole('navigation')).getAllByRole('link');
  expect(links.map((a) => [a.getAttribute('href'), a.getAttribute('aria-current')])).toEqual([
    [`/releases?v=${APP_VERSION}`, null], ['/releases?v=0.1.0', 'true'],
  ]);
  expect(links[0].textContent).toContain('사용 중');
});

it('offers the versions as a choice where the list has no room', async () => {
  await open();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '0.1.0' } });
  expect(push).toHaveBeenCalledWith('/releases?v=0.1.0');
});

it('says that a version of the address is not known, and shows the running one', async () => {
  query = 'v=9.9.9';
  const shown = await open();
  expect(within(shown).getByRole('heading', { level: 2 }).textContent).toBe(`v${APP_VERSION}`);
  expect(screen.getByRole('status').textContent).toBe('9.9.9 버전의 기록이 없어 사용 중인 버전을 표시합니다.');
});

it('speaks the language of the pages', async () => {
  const shown = await open('en');
  expect(within(shown).getByRole('heading', { level: 3 }).textContent).toBe('Added');
  expect(shown.textContent).toContain('A new page.');
});

it('says so when the changes cannot be read', async () => {
  fetchMock.mockImplementationOnce(() => Promise.resolve(new Response('', { status: 500 })));
  render(<LanguageProvider initialLang="ko"><ReleasesPage /></LanguageProvider>);
  expect((await screen.findByRole('alert')).textContent).toContain('변경 내용을 불러오지 못했습니다.');
});
