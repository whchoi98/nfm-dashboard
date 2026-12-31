import { afterEach, describe, it, expect } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import ReportDocument from './ReportDocument';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import type { ReportData } from '@/lib/report';

// No vitest globals in this repo, so testing-library's auto-cleanup does not
// run between tests — clean up explicitly (matches AnomalyDetailPanel tests).
afterEach(cleanup);

const data: ReportData = {
  kpis: { dataTransferred: 1_500_000_000, retransmissions: 12, timeouts: 3, rtt: 900, rttP50: 1500, rttP95: 3_000_000, nhi: 0 },
  topTalkers: [
    { label: 'default/api ↔ default/web', bytes: 2_000_000_000, usd: 0.04 },
    { label: 'kube-system/dns', bytes: 500_000, usd: 0 },
  ],
  breachCount: 2,
  anomalies: [{ label: 'default/api', kind: 'retrans', severity: 'critical', metric: 'RETRANSMISSIONS', value: 25, baseline: 10 }],
  cost: {
    totalUsd: 0.025, monthlyRunRate: 18, windowSeconds: 3600, ratePerGbPerDirection: 0.01,
    billedCategories: ['INTER_AZ', 'INTER_VPC', 'INTER_REGION'],
    byCategory: [{ category: 'INTER_AZ', bytes: 2_000_000_000, usd: 0.02 }],
  },
};

const renderDoc = (d: ReportData = data) =>
  render(<LanguageProvider><ReportDocument data={d} generatedAt="2026. 7. 14. 09:00 GMT+9" /></LanguageProvider>);

describe('ReportDocument', () => {
  it('names the period in words', () => {
    renderDoc();
    expect(screen.getByTestId('report-doc').textContent).toContain('기간: 최근 60분');
  });

  it('renders the cost-estimation basis block with the rate and billed categories', () => {
    renderDoc();
    expect(screen.getByTestId('report-cost-basis')).toBeTruthy();
    // ko default: rate string includes 0.01; INTER_AZ appears in the billed list
    expect(screen.getByText(/0\.01/)).toBeTruthy();
    expect(screen.getByTestId('report-doc')).toBeTruthy();
  });

  it('renders KPI tiles and the INTER_AZ cost-detail row', () => {
    renderDoc();
    expect(screen.getByTestId('report-kpis')).toBeTruthy();
    expect(screen.getByText('1.5 GB')).toBeTruthy(); // dataTransferred tile
    const azRow = screen.getByTestId('report-cost-row-INTER_AZ');
    expect(azRow.textContent).toContain('2 GB');
    expect(azRow.textContent).toContain('$0.02');
  });

  it('renders top-talker bars and the anomaly row', () => {
    renderDoc();
    expect(screen.getByText('default/api ↔ default/web')).toBeTruthy();
    expect(screen.getByTestId('report-talker-bar-0')).toBeTruthy(); // widest bar
    expect(screen.getByText('재전송 25.0/GB, 기준 10')).toBeTruthy();
  });

  it('shows the empty-state when there are no anomalies', () => {
    renderDoc({ ...data, anomalies: [] });
    expect(screen.getByTestId('report-anomalies-empty')).toBeTruthy();
  });

  it('says the hours were not compared instead of "none"', () => {
    renderDoc({ ...data, anomalies: [], insufficientPrior: true });
    expect(screen.getByTestId('report-anomalies-empty').textContent).toBe(ko['common.insufficientPrior']);
  });

  it('keeps the threshold rows and adds that note when the hours were not compared', () => {
    renderDoc({ ...data, insufficientPrior: true });
    expect(screen.getByText('재전송 25.0/GB, 기준 10')).toBeTruthy();
    expect(screen.getByText(ko['common.insufficientPrior'])).toBeTruthy();
  });

  // It is printed on white from the dark theme too: the print style sets the colors of the text
  // roles and of the hairlines to their light values, and can do nothing about a `dark:` class.
  it('has no color of its own for the dark theme, no serif heading and no box in its card', () => {
    renderDoc();
    const html = screen.getByTestId('report-doc').outerHTML;
    expect(html).not.toContain('dark:');
    expect(html).not.toContain('font-serif');
    expect(html).not.toMatch(/rounded-(xl|card)/);
  });
});
