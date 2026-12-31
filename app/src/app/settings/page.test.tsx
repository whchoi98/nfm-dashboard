import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { DEFAULT_SETTINGS } from '@/lib/settings';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import SettingsPage from './page';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ monitors: [] })));
});
afterEach(() => {
  cleanup();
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
