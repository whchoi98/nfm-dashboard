// The health matrix reads one 5-minute bucket, and its url changes with the clock.
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import TopologyPage from './page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/topology/AdjacencyMatrix', () => ({
  default: ({ flows }: { flows?: unknown[] }) => <p data-testid="matrix-flows">{flows?.length}</p>,
}));
let flows: { flows: unknown[]; total?: number } | null;
const topology = { nodes: [], edges: [], generatedAt: '2026-12-30T12:00:00Z' };
vi.mock('@/lib/use-polling', () => ({
  // The map, which the page opens with, has no answer here.
  usePolling: (url: string | null) => ({
    data: url?.startsWith('/api/flows') ? flows : url === '/api/topology' ? topology : null, error: null, loading: false,
  }),
}));

afterEach(cleanup);

it('keeps the last bucket on screen while the next one loads', () => {
  flows = { flows: [{}, {}] };
  const view = () => <LanguageProvider><TopologyPage /></LanguageProvider>;
  const { rerender } = render(view());
  fireEvent.click(screen.getByTestId('topology-view-matrix'));
  const levels = () => screen.getAllByLabelText('집계 수준').map((s) => within(s).getAllByRole('option').map((o) => o.textContent));
  expect(levels()).toEqual([['클러스터', '네임스페이스', '서비스', 'Pod']]);
  fireEvent.click(screen.getByTestId('topology-matrix-mode-health'));
  // The level of the other mode would change nothing here.
  expect(levels()).toEqual([['서비스', '네임스페이스', 'AZ', 'VPC']]);
  expect(screen.getByTestId('matrix-flows').textContent).toBe('2');

  flows = null;
  rerender(view());
  expect(screen.getByTestId('matrix-flows').textContent).toBe('2');
});

it('says from how many of the reports the matrix is made when there are too many', () => {
  const open = () => {
    render(<LanguageProvider><TopologyPage /></LanguageProvider>);
    fireEvent.click(screen.getByTestId('topology-view-matrix'));
    fireEvent.click(screen.getByTestId('topology-matrix-mode-health'));
  };
  flows = { flows: [{}, {}], total: 1500 };
  open();
  expect(screen.getByTestId('matrix-cut').textContent).toBe('이 5분 구간의 보고 1,500건 중 2건으로 만든 매트릭스입니다');
  cleanup();
  flows = { flows: [{}, {}] };
  open();
  expect(screen.queryByTestId('matrix-cut')).toBeNull();
});
