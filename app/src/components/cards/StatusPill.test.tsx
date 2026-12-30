import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import StatusPill from './StatusPill';

afterEach(cleanup);

it.each(['ok', 'warn', 'danger'] as const)('writes the %s word and icon in ink on a filled pill, in both themes', (status) => {
  render(<StatusPill status={status} label="word" />);
  const pill = screen.getByText('word');
  expect(pill.className).toContain('text-ink');
  expect(pill.className).not.toContain('dark:text-');
  expect(pill.style.backgroundColor).not.toBe('');
  // No color of its own: the icon takes the ink of the text.
  expect(pill.querySelector('svg')!.getAttribute('style')).toBeNull();
});
