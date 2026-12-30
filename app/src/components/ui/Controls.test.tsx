import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import Toplist from '@/components/analytics/Toplist';
import FlowTable from '@/components/FlowTable';
import { LensState } from '@/app/insights/tabs/shared';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import { Card } from './Controls';

afterEach(cleanup);
const show = (ui: React.ReactNode) => render(<LanguageProvider>{ui}</LanguageProvider>);

it('draws a card with the one card style and shows a cut title in full on hover', () => {
  show(<Card title="Traffic" testId="card">body</Card>);
  const card = screen.getByTestId('card');
  expect(card.className).toContain('ui-card');
  expect(card.className).not.toMatch(/shadow|\bp-\d|\bbg-/);
  expect(screen.getByRole('heading', { name: 'Traffic' }).title).toBe('Traffic');
});

// The card must not jump when the first load ends without data or fails.
it('says loading, empty and failed in the same height, each in its own words', () => {
  const states = [
    { ui: <LensState loading error={null}>x</LensState>, words: ko['common.loading'] },
    { ui: <LensState loading={false} error="boom">x</LensState>, words: ko['common.error'] },
    { ui: <LensState loading={false} error={null} empty>x</LensState>, words: ko['chart.empty'] },
    { ui: <LensState loading={false} error={null}><Toplist rows={[]} /></LensState>, words: ko['toplist.empty'] },
  ];
  for (const { ui, words } of states) {
    const { container } = show(ui);
    expect(container.textContent).toBe(words);
    expect((container.firstElementChild as HTMLElement).className).toMatch(/\bh-32\b/);
    cleanup();
  }
});

it('keeps the words and the height of an empty flow table', () => {
  show(<FlowTable flows={[]} />);
  const table = screen.getByTestId('flow-table');
  expect(table.textContent).toBe(ko['table.empty']);
  expect(table.className).toMatch(/\bh-40\b/);
});
