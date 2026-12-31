import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clickAnalyze } from '@/components/chat/test-click';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import WorkloadPage from './page';

const LONG = 'arn:aws:ec2:ap-northeast-2:123456789012:network-interface/eni-0123456789abcdef0';
const data = {
  cycleTs: '2026-12-30T10:00:00Z',
  rows: [{
    metric: 'DATA_TRANSFERRED', category: 'INTER_AZ',
    rows: [
      { localSubnetId: 'subnet-1', localAz: 'ap-northeast-2a', remoteIdentifier: LONG, value: 1_500_000 },
      { localSubnetId: 'subnet-2', localAz: 'ap-northeast-2b', value: 10 },
    ],
  }],
};
vi.mock('@/lib/use-polling', () => ({ usePolling: () => ({ data, error: null, loading: false }) }));

afterEach(cleanup);

it('shows a cut name in full on hover and lines up all rows', () => {
  render(<LanguageProvider><WorkloadPage /></LanguageProvider>);
  const table = within(screen.getByTestId('workload-contributors-DATA_TRANSFERRED')).getByRole('table');
  expect(table.className).toContain('ui-table-dense');
  expect(within(table).getByTitle(LONG).textContent).toBe(LONG);
  // No cell may wrap, or its row gets higher than the others.
  const cells = [...table.querySelectorAll('tbody td')];
  expect(cells.length).toBeGreaterThan(0);
  for (const cell of cells) expect(cell.closest('.whitespace-nowrap')).not.toBeNull();
});

it('asks the chat about the chosen category', () => {
  render(<LanguageProvider><WorkloadPage /></LanguageProvider>);
  expect(clickAnalyze()?.hint).toMatchObject({ kind: 'contributors', view: { category: 'all' } });
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'INTER_AZ' } });
  expect(clickAnalyze()?.hint).toMatchObject({ kind: 'contributors', view: { category: 'INTER_AZ' } });
});
