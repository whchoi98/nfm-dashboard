import { afterEach, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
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

it.each(cases)('$name uses no text fainter than 60%', ({ element }) => {
  const { container } = render(<LanguageProvider>{element}</LanguageProvider>);
  expect(container.innerHTML).toContain('text-ink/60');
  expect(container.innerHTML).not.toMatch(/(ink|white)\/[1-5]\d\b/);
});
