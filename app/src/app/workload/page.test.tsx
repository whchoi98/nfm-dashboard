import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clickAnalyze } from '@/components/chat/test-click';
import { ClusterProvider } from '@/components/ClusterContext';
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
  expect(within(table).getByTitle(LONG).textContent).toBe('eni-0123456789abcdef0');
  // No cell may wrap, or its row gets higher than the others.
  const cells = [...table.querySelectorAll('tbody td')];
  expect(cells.length).toBeGreaterThan(0);
  for (const cell of cells) expect(cell.closest('.whitespace-nowrap')).not.toBeNull();
});

it('shows 50 contributors at first and keeps the heads in view', () => {
  const rows = data.rows[0].rows;
  data.rows[0].rows = Array.from({ length: 70 }, (_, i) => ({ localSubnetId: `subnet-${i}`, localAz: 'ap-northeast-2a', remoteIdentifier: `r${i}`, value: 100 - i }));
  render(<LanguageProvider><WorkloadPage /></LanguageProvider>);
  data.rows[0].rows = rows;
  const card = within(screen.getByTestId('workload-contributors-DATA_TRANSFERRED'));
  expect(card.getByRole('table').closest('.ui-long-table')).not.toBeNull();
  expect(card.getAllByRole('row')).toHaveLength(51);
  fireEvent.click(card.getByRole('button', { name: '20개 더 보기' }));
  expect(card.getAllByRole('row')).toHaveLength(71);
});

it('tells rows of the same subnet apart by their other side', () => {
  render(<LanguageProvider><WorkloadPage /></LanguageProvider>);
  const [first, second] = within(screen.getByTestId('workload-metric-DATA_TRANSFERRED')).getAllByRole('listitem');
  expect(first.textContent).toContain('eni-0123456789abcdef0');
  expect(second.textContent).toContain('AZ 간');
  expect(second.textContent).not.toContain(',');
});

it('has no column that is empty for every row', () => {
  render(<LanguageProvider><WorkloadPage /></LanguageProvider>);
  expect(screen.queryByText('리전')).toBeNull();
});

it('asks the chat about the chosen category', () => {
  render(<LanguageProvider><WorkloadPage /></LanguageProvider>);
  expect(clickAnalyze()?.hint).toMatchObject({ kind: 'contributors', view: { category: 'all' } });
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'INTER_AZ' } });
  expect(clickAnalyze()?.hint).toMatchObject({ kind: 'contributors', view: { category: 'INTER_AZ' } });
});

it('says that it shows all clusters while one is chosen', () => {
  const at = (query: string, clusters: string[]) => {
    cleanup();
    sessionStorage.clear();
    window.history.replaceState(null, '', `/${query}`);
    render(<LanguageProvider><ClusterProvider clusters={clusters}><WorkloadPage /></ClusterProvider></LanguageProvider>);
    return screen.queryByText('이 페이지의 값은 클러스터를 선택해도 모든 클러스터 기준입니다') !== null;
  };
  expect(at('?cluster=blue', ['blue', 'green'])).toBe(true);
  expect(at('', ['blue', 'green'])).toBe(false);
  expect(at('?cluster=blue', ['blue'])).toBe(false);
  window.history.replaceState(null, '', '/');
  sessionStorage.clear();
});
