import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import { analyzeInChat } from '@/lib/chat-launcher';
import AnalyzeButton from './AnalyzeButton';

vi.mock('@/lib/chat-launcher', () => ({ analyzeInChat: vi.fn() }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const show = (ui: React.ReactElement) => render(<LanguageProvider>{ui}</LanguageProvider>);

it('asks the question of its page', () => {
  show(<AnalyzeButton topic="cost" />);
  const button = screen.getByRole('button', { name: ko['analyze.button'] });
  // Says what happens: the click sends a question.
  expect(button.title).toBe(ko['analyze.q.cost']);
  fireEvent.click(button);
  expect(analyzeInChat).toHaveBeenCalledExactlyOnceWith(ko['analyze.q.cost'], { kind: 'cost', deep: true, exact: true });
});

it('passes on what stands on the page', () => {
  show(<AnalyzeButton topic="reports" report={{ type: 'week', from: '2026-12-21' }} view={{ namespace: 'all' }} />);
  fireEvent.click(screen.getByTestId('page-analyze'));
  expect(analyzeInChat).toHaveBeenCalledWith(ko['analyze.q.reports'],
    { kind: 'report', deep: true, exact: true, report: { type: 'week', from: '2026-12-21' }, view: { namespace: 'all' } });
});

it('says why it cannot be used yet', () => {
  show(<AnalyzeButton topic="history" unavailable="no closed day" />);
  const button = screen.getByTestId<HTMLButtonElement>('page-analyze');
  expect([button.disabled, button.title]).toEqual([true, 'no closed day']);
});
