import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import { DEFAULT_FILTERS } from '@/lib/analytics/filters';
import { moversLens, type MoversResult } from '@/lib/analytics/movers';
import MoversTab from './MoversTab';

let pollData: MoversResult;
vi.mock('@/lib/use-polling', () => ({
  usePolling: () => ({ data: pollData, error: null, loading: false }),
}));

afterEach(cleanup);

it('shows the insufficientPrior message instead of insights.movers.empty', () => {
  pollData = { ...moversLens([], []), insufficientPrior: true };
  render(
    <LanguageProvider>
      <MoversTab filters={DEFAULT_FILTERS} />
    </LanguageProvider>,
  );
  // All four widgets, the went-silent one included: nothing was compared.
  expect(screen.getAllByText('비교할 이전 기간의 데이터가 부족합니다')).toHaveLength(4);
  expect(screen.queryByText(ko['insights.movers.empty'])).toBeNull();
  expect(screen.queryByText(ko['insights.movers.silentEmpty'])).toBeNull();
});
