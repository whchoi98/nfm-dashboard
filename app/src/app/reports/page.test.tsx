import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { downloadText } from '@/lib/csv';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import type { Lang } from '@/lib/i18n/lang';
import type { ReportData } from '@/lib/report';
import ko from '@/lib/i18n/translations/ko.json';
import en from '@/lib/i18n/translations/en.json';
import ReportsPage from './page';

const data: ReportData = {
  kpis: { dataTransferred: 5e9, retransmissions: 12, timeouts: 0, rtt: 900, rttP50: null, rttP95: null, nhi: 0 },
  topTalkers: [{ label: 'shop/cart → shop/db', bytes: 1_234_567, usd: 0.004 }],
  breachCount: 0,
  anomalies: [],
  cost: {
    totalUsd: 0.004, monthlyRunRate: 1_234.5, windowSeconds: 10_800, ratePerGbPerDirection: 0.01,
    billedCategories: ['INTER_AZ'], byCategory: [{ category: 'INTER_AZ', bytes: 1_234_567, usd: 0.004 }],
  },
};
vi.mock('@/lib/use-polling', () => ({ usePolling: () => ({ data, error: null, loading: false }) }));
vi.mock('@/lib/csv', async (original) => ({ ...(await original<object>()), downloadText: vi.fn() }));
const saved = vi.mocked(downloadText);

beforeEach(() => {
  localStorage.clear();
  document.cookie = 'nfm-lang=; Max-Age=0; Path=/';
  saved.mockClear();
  vi.useFakeTimers({ now: new Date(2026, 11, 30, 15, 45), toFake: ['Date'] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const CASES: [Lang, Record<string, string>, string, string][] = [
  ['ko', ko, '2026. 12. 30. 15:45', '0.01달러 미만'],
  ['en', en, 'Dec 30, 2026, 15:45', 'less than $0.01'],
];

it.each(CASES)('says when it was made and what it costs in the language of the app (%s)', (lang, texts, time, belowCent) => {
  render(<LanguageProvider initialLang={lang}><ReportsPage /></LanguageProvider>);
  const doc = screen.getByTestId('report-doc');
  expect(doc.textContent).toContain(`${texts['report.generatedAt']}: ${time}`);
  expect(doc.textContent).toContain(belowCent);
  expect(doc.textContent).toContain('$1,234.50');
  expect(doc.textContent).not.toMatch(/\d{4}-\d\d-\d\dT/);

  fireEvent.click(screen.getByRole('button', { name: texts['reports.downloadMd'] }));
  const markdown = saved.mock.calls[0][1];
  expect(markdown).toContain(`${texts['report.generatedAt']}: ${time}`);
  expect(markdown).toContain(belowCent);
  expect(markdown).not.toMatch(/\d{4}-\d\d-\d\dT/);

  // A CSV file is for another program: the numbers stay as they are.
  fireEvent.click(screen.getByRole('button', { name: texts['reports.downloadCsv'] }));
  expect(saved.mock.calls[1][1]).toContain('1234567,0.004');
});
