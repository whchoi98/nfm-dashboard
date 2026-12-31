import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { DEFAULT_SETTINGS } from '@/lib/settings';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import SettingsPage from './page';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ monitors: [] })));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

// The settings belong to one browser. The judge knows only the defaults.
it.each([
  ['ko', '재전송 기준 (GB당 횟수)', '이상 이력과 그 메시지는 이 값과 관계없이 항상 기본값(재전송 GB당 10회, 타임아웃 GB당 5회, 급증 3배)으로 판정합니다.'],
  ['en', 'Retransmission threshold (count per GB)', 'The incident history and its messages always use the defaults (10 retransmissions and 5 timeouts per GB, a spike of 3 times), whatever is set here.'],
] as const)('says that the messages use the default thresholds (%s)', async (lang, field, sentence) => {
  render(<LanguageProvider initialLang={lang}><SettingsPage /></LanguageProvider>);
  await act(async () => {});
  // In the card of the fields that it is about.
  expect(within(screen.getByText(sentence).parentElement!).getByLabelText(field)).toBeTruthy();
  expect([DEFAULT_SETTINGS.retransThreshold, DEFAULT_SETTINGS.timeoutThreshold, DEFAULT_SETTINGS.anomalySigma]).toEqual([10, 5, 3]);
});

const open = async () => {
  render(<LanguageProvider initialLang="ko"><SettingsPage /></LanguageProvider>);
  await act(async () => {});
};

it('offers only settings that change a page', async () => {
  await open();
  const page = screen.getByTestId('settings-page');
  expect([...page.querySelectorAll('select, input')].map((e) => within(page).getByLabelText(e.closest('label')!.firstChild!.textContent!) === e)).toEqual([true, true, true, true]);
  expect(page.textContent).not.toMatch(/GB당 비용|모니터 필터|나중에/);
});

it('goes back to the default for a threshold of 0', async () => {
  await open();
  const field = screen.getByLabelText<HTMLInputElement>('재전송 기준 (GB당 횟수)');
  fireEvent.change(field, { target: { value: '0' } });
  expect(localStorage.getItem('nfm-settings')).toBeNull();
  fireEvent.blur(field);
  expect(field.value).toBe('10');
});

it('has the commands for the alarms and for the incidents', async () => {
  await open();
  const code = screen.getByTestId('settings-page').querySelector('pre')!.textContent!.split('\n');
  expect(code.map((line) => /ap-northeast-2:<account-id>:(\S+) --protocol email/.exec(line)?.[1])).toEqual(['nfm-dashboard-alarms', 'nfm-incidents']);
});
