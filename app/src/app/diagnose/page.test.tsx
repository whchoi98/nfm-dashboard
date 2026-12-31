import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import { sendSse, type SseHandlers } from '@/lib/use-sse';
import DiagnosePage from './page';

vi.mock('@/lib/use-sse', async (original) => ({
  ...(await original<object>()), sendSse: vi.fn(() => ({ abort: vi.fn() })),
}));
const sent = vi.mocked(sendSse);

afterEach(() => {
  cleanup();
  sent.mockClear();
});
const show = () => render(<LanguageProvider><DiagnosePage /></LanguageProvider>);
const run = () => fireEvent.click(screen.getByTestId('diagnose-run'));
const handlers = () => sent.mock.calls.at(-1)![2] as SseHandlers;

it('calls the AI only on request, and says before what it will do', () => {
  show();
  expect(sent).not.toHaveBeenCalled();
  expect(screen.getByText(ko['diagnose.hint'])).toBeTruthy();
  run();
  expect(sent).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(ko['diagnose.hint'])).toBeNull();
  expect(screen.getByText(ko['diagnose.running'])).toBeTruthy();
  run();
  expect(sent).toHaveBeenCalledTimes(1);
});

it('says that the request failed, with an icon', () => {
  show();
  run();
  act(() => handlers().onError?.({ message: 'unauthorized' }));
  const failure = screen.getByRole('alert');
  expect(failure.textContent).toBe(ko['chat.errAuth']);
  expect(failure.querySelector('svg')).not.toBeNull();
});
