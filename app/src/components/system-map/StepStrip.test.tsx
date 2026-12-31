import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import { askState, collectState } from '@/lib/system-map/state';
import { StepStrip } from './StepStrip';

const view = collectState({
  checkedAt: '2026-12-30T03:08:20Z',
  collect: {
    cycleTs: '2026-12-30T03:05:00Z', ageSeconds: 200,
    stats: { started: 60, succeeded: 57, failed: 3, throttled: 2, rows: 332 },
  },
  history: [],
  archive: { errors: 0, iteratorAgeMs: 3000, incomingRecords: 664, freshnessSeconds: 330 },
  judge: null,
}, false);
const selected = vi.fn();

function Harness({ initial }: { initial: string }) {
  const [step, setStep] = useState(initial);
  const [onSelect] = useState(() => (id: string) => {
    selected(id);
    setStep(id);
  });
  return <StepStrip flow="collect" view={view} step={step} onSelect={onSelect} />;
}

beforeEach(() => {
  vi.useFakeTimers();
  selected.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const show = (initial = 'start') => render(<LanguageProvider><Harness initial={initial} /></LanguageProvider>);
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const picks = () => selected.mock.calls.map(([id]) => id);

it('shows number, name, state in words, value and note of each step', () => {
  show();
  const buttons = screen.getAllByRole('listitem').map((li) => li.textContent);
  expect(buttons).toHaveLength(6);
  // In order: the value alone.
  expect(buttons[0]).toBe('1시작3분 전');
  expect(buttons[1]).toContain('지연');
  expect(buttons[1]).toContain('일부 실패 3건');
  expect(buttons[1]).toContain('재시도 2회');
});

it('a step in order without a value says so in words', () => {
  const thinking = askState([{ at: 0, type: 'sent' }, { at: 20, type: 'status', stage: 'connecting' },
    { at: 400, type: 'tools_ready', count: 27, ms: 380, cached: false }]);
  render(<LanguageProvider><StepStrip flow="ask" view={thinking} step="send" onSelect={() => {}} /></LanguageProvider>);
  expect(screen.getAllByRole('listitem').map((li) => li.textContent))
    .toEqual(['1전송정상', '2분류아직 측정하지 않음', '3수치 계산아직 측정하지 않음', '4준비도구 27개', '5추론진행 중',
      '6도구아직 측정하지 않음', '7답변아직 측정하지 않음']);
});

it('a tool name may break after its underscores', () => {
  const calling = askState([{ at: 0, type: 'sent' }, { at: 20, type: 'status', stage: 'tool:nfm-mcp-target___get_network_health' }]);
  render(<LanguageProvider><StepStrip flow="ask" view={calling} step="send" onSelect={() => {}} /></LanguageProvider>);
  expect(screen.getByText('get_network_health').innerHTML).toBe('get_<wbr>network_<wbr>health');
});

it('play advances every 2.6 s, stops on the last step and never starts by itself', async () => {
  show();
  await wait(20_000);
  expect(picks()).toEqual([]);

  press('재생');
  // The current step is highlighted at once, also when none was before.
  expect(picks()).toEqual(['start']);
  await wait(2599);
  expect(picks()).toEqual(['start']);
  await wait(1);
  expect(picks()).toEqual(['start', 'query']);
  for (let i = 0; i < 4; i++) await wait(2600);
  expect(picks()).toEqual(['start', 'query', 'store', 'archive', 'judge', 'notify']);
  expect(screen.getByRole('button', { name: '재생' })).toBeTruthy();
  await wait(20_000);
  expect(picks()).toHaveLength(6);
});

it('play on the last step starts again from the first', async () => {
  show('notify');
  press('재생');
  await wait(2600);
  expect(picks()).toEqual(['start', 'query']);
});

it('playback stops when it is paused and when a step is chosen by hand', async () => {
  show();
  press('재생');
  press('일시정지');
  await wait(20_000);
  expect(picks()).toEqual(['start']);

  press('재생');
  fireEvent.click(screen.getByRole('button', { name: /조회/ }));
  await wait(20_000);
  expect(picks()).toEqual(['start', 'start', 'query']);
  expect(screen.getByRole('button', { name: '재생' })).toBeTruthy();
});
