// The health matrix reads one 5-minute bucket, and its url changes with the clock.
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import TopologyPage from './page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/topology/AdjacencyMatrix', () => ({
  default: ({ flows }: { flows?: unknown[] }) => <p data-testid="matrix-flows">{flows?.length}</p>,
}));
let flows: { flows: unknown[] } | null;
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
  fireEvent.click(screen.getByTestId('topology-matrix-mode-health'));
  expect(screen.getByTestId('matrix-flows').textContent).toBe('2');

  flows = null;
  rerender(view());
  expect(screen.getByTestId('matrix-flows').textContent).toBe('2');
});
