import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { LensState } from '@/app/insights/tabs/shared';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import CollectionStatusCard from './CollectionStatusCard';

afterEach(cleanup);

const stats = { started: 4, succeeded: 4, failed: 0, throttled: 0, rows: 10 };

const cases = [
  { name: 'the collection card',
    element: <CollectionStatusCard status={{ cycleTs: '2026-12-30T12:00:00Z', stats }} /> },
  { name: 'the collection card before the first cycle', element: <CollectionStatusCard status={null} /> },
  { name: 'the empty lens', element: <LensState loading={false} error={null} empty>x</LensState> },
  { name: 'the failed lens', element: <LensState loading={false} error="boom">x</LensState> },
];

it.each(cases)('$name uses no text fainter than the muted role', ({ element }) => {
  const { container } = render(<LanguageProvider>{element}</LanguageProvider>);
  expect(container.innerHTML).toContain('text-muted');
  expect(container.innerHTML).not.toMatch(/text-(ink|white)\/\d/);
});

it('marks failed and throttled calls as a warning, and only those', () => {
  const show = (failed: number, throttled: number) => {
    cleanup();
    render(
      <LanguageProvider>
        <CollectionStatusCard status={{ cycleTs: '2026-12-30T12:00:00Z', stats: { ...stats, failed, throttled } }} />
      </LanguageProvider>,
    );
    return screen.queryAllByText('주의').map((mark) => mark.closest('div')!.textContent);
  };
  expect(show(0, 0)).toEqual([]);
  expect(show(2, 0)).toEqual(['실패2주의']);
  expect(show(0, 3)).toEqual(['호출 제한3주의']);
});
