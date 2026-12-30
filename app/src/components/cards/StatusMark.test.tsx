import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import StatusBadge from './StatusBadge';
import StatusMark from './StatusMark';

afterEach(cleanup);

it.each(['warn', 'danger'] as const)('writes the %s word and icon in ink on a filled pill, in both themes', (status) => {
  render(<StatusMark status={status} label="word" />);
  const pill = screen.getByText('word');
  expect(pill.className).toContain('text-ink');
  expect(pill.className).not.toContain('dark:text-');
  expect(pill.style.backgroundColor).not.toBe('');
  // No color of its own: the icon takes the ink of the text.
  expect(pill.querySelector('svg')!.getAttribute('style')).toBeNull();
});

it.each(['ok', 'unknown'] as const)('writes %s as a plain word: no pill, no icon, no color', (status) => {
  render(<StatusMark status={status} label="word" />);
  const word = screen.getByText('word');
  expect(word.className).toContain('text-muted');
  expect(word.className).not.toMatch(/\bbg-|rounded/);
  expect(word.getAttribute('style')).toBeNull();
  expect(word.querySelector('svg')).toBeNull();
});

it.each([
  [0, '정상', false],
  [1, '저하', true],
  [null, '알 수 없음', false],
])('marks a network health indicator of %s as %s', (value, word, pill) => {
  render(<LanguageProvider><StatusBadge value={value} testId="nhi" /></LanguageProvider>);
  const badge = screen.getByTestId('nhi');
  expect(badge.textContent).toBe(word);
  expect(badge.querySelector('svg') !== null).toBe(pill);
});
