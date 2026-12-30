// The system map page as a visitor sees it. The real hooks and states run; only fetch is replaced.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clockTime } from '@/lib/format';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import { requestRefresh } from '@/lib/refresh-bus';
import { FLOWS } from '@/lib/system-map/map';
import type { SystemPayload } from '@/lib/system-map/state';
import SystemPage from './page';

const CYCLE = '2026-12-30T03:05:00Z';
const CHECKED = '2026-12-30T03:08:20Z';
const stats = { started: 60, succeeded: 60, failed: 0, throttled: 0, rows: 332 };
const payload = (collect: Partial<SystemPayload['collect']> = {}): SystemPayload => ({
  checkedAt: CHECKED,
  collect: { cycleTs: CYCLE, ageSeconds: 200, stats, ...collect },
  history: [{ cycleTs: CYCLE, stats }],
  archive: { errors: 0, iteratorAgeMs: 3000, incomingRecords: 664, freshnessSeconds: 330 },
});

let reply: () => Response | Promise<Response>;
const fetchMock = vi.fn(async (_url: string) => reply());

beforeEach(() => {
  reply = () => Response.json(payload());
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const open = async () => {
  const result = render(<LanguageProvider><SystemPage /></LanguageProvider>);
  await act(async () => {});
  return result;
};
const map = () => screen.getByRole('img');
const node = (id: string) => map().querySelector<SVGGElement>(`[data-node="${id}"]`)!;
const dimmed = () => [...map().querySelectorAll('[data-dimmed]')].map((n) => n.getAttribute('data-node')).filter(Boolean);
const steps = () => within(screen.getByRole('list', { name: '단계' })).getAllByRole('button');
const current = () => steps().filter((b) => b.getAttribute('aria-current') === 'step').map((b) => b.textContent);
const tab = (name: string) => screen.getByRole('tab', { name });
const collectNodes = [...new Set(FLOWS.collect.steps.flatMap((s) => s.nodes))];

describe('/system', () => {
  it('/system shows the last collection, the query counts and the archive lag without a click', async () => {
    await open();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/system']);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('시스템 구조');
    expect(tab('수집').getAttribute('aria-selected')).toBe('true');
    expect(node('collector').textContent).toContain('3분 전');
    expect(node('nfm').textContent).toContain('60/60, 332행');
    expect(node('dynamodb').textContent).toContain('완료');
    expect(node('firehose').textContent).toContain('664건 수신');
    expect(node('s3').textContent).toContain('최대 330초 대기');
    // Nothing is chosen yet, so no part of the flow is dimmed.
    expect(dimmed()).toEqual([]);
  });

  it('a failed refetch turns the nodes to 확인할 수 없음 although usePolling keeps the old data', async () => {
    const { container } = await open();
    reply = () => Response.json({ error: 'internal error' }, { status: 500 });
    await act(async () => requestRefresh());
    for (const id of collectNodes) {
      expect(node(id).getAttribute('data-state'), id).toBe('unknown');
      expect(node(id).textContent, id).toContain('확인할 수 없음');
    }
    for (const old of ['3분 전', '60/60', '332', '330초', clockTime(CHECKED), clockTime(CYCLE)]) {
      expect(container.textContent).not.toContain(old);
    }
    expect(screen.getByRole('status').textContent).toContain('상태를 가져오지 못했습니다');

    reply = () => Response.json(payload());
    await act(async () => requestRefresh());
    expect(node('nfm').textContent).toContain('60/60, 332행');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('while the first answer is on its way the page says so and shows no value', async () => {
    let answer!: (r: Response) => void;
    reply = () => new Promise((resolve) => (answer = resolve));
    await open();
    expect(screen.getByRole('status').textContent).toBe('불러오는 중…');
    expect(node('collector').getAttribute('data-state')).toBe('unknown');
    await act(async () => answer(Response.json(payload())));
    expect(screen.queryByRole('status')).toBeNull();
    expect(node('collector').getAttribute('data-state')).toBe('ok');
  });

  it('reads the state again every 60 s', async () => {
    vi.useFakeTimers();
    await open();
    reply = () => Response.json(payload({ ageSeconds: 260 }));
    await act(() => vi.advanceTimersByTimeAsync(59_000));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(node('collector').textContent).toContain('4분 전');
  });

  it('a stopped collection is delayed, and its last values are marked as those of the last collection', async () => {
    reply = () => Response.json(payload({ ageSeconds: 1500 }));
    await open();
    expect(node('collector').getAttribute('data-state')).toBe('delayed');
    expect(node('nfm').textContent).toContain('확인할 수 없음');
    expect(node('nfm').textContent).not.toContain('60/60');
    expect(steps()[0].textContent).toContain('지연');
    expect(steps()[0].textContent).toContain('수집이 시작되지 않았거나 저장하기 전에 멈췄습니다');
    expect(steps()[1].textContent).toContain('확인할 수 없음');
    expect(steps()[1].textContent).toContain('마지막 수집 기준');
  });

  it('selecting a step dims the other nodes; ArrowRight and ArrowLeft move the selection and stop at the ends', async () => {
    await open();
    fireEvent.click(steps()[2]);
    expect(current()).toEqual([expect.stringContaining('저장')]);
    expect(dimmed()).not.toContain('collector');
    expect(dimmed()).not.toContain('dynamodb');
    expect(dimmed()).toHaveLength(19);

    fireEvent.keyDown(steps()[2], { key: 'ArrowRight' });
    expect(document.activeElement).toBe(steps()[3]);
    expect(current()).toEqual([expect.stringContaining('보관')]);
    expect(dimmed()).toContain('collector');
    fireEvent.keyDown(steps()[3], { key: 'ArrowRight' });
    expect(current()).toEqual([expect.stringContaining('보관')]);

    for (let i = 3; i > 0; i--) fireEvent.keyDown(steps()[i], { key: 'ArrowLeft' });
    expect(current()).toEqual([expect.stringContaining('시작')]);
    fireEvent.keyDown(steps()[0], { key: 'ArrowLeft' });
    expect(current()).toEqual([expect.stringContaining('시작')]);
    expect(document.activeElement).toBe(steps()[0]);
    expect(dimmed()).not.toContain('scheduler');
  });

  it('the detail follows the selected step', async () => {
    await open();
    const detail = () => screen.getByTestId('step-detail').textContent;
    expect(detail()).toContain('스케줄러는 5분마다 수집 Lambda를 실행합니다');
    fireEvent.click(steps()[3]);
    expect(detail()).toContain('Firehose가 S3 보관소에 씁니다');
    expect(detail()).toContain(clockTime(CHECKED));
  });

  it('page load and AI question show their parts as not measured yet and send nothing', async () => {
    await open();
    for (const [name, step, count] of [['화면 조회', '캐시 확인', 4], ['AI 질문', '추론', 5]] as const) {
      fireEvent.click(tab(name));
      expect(tab(name).getAttribute('aria-selected')).toBe('true');
      expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(tab(name).id);
      expect(steps()).toHaveLength(count);
      expect(steps().some((b) => b.textContent!.includes(step))).toBe(true);
      expect(node('app').textContent).toContain('아직 측정하지 않음');
      expect(node('collector').getAttribute('data-state')).toBe('unused');
      expect(screen.queryByText('최근 수집')).toBeNull();
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('the flow tabs move with the arrow keys and a new flow starts without a selected step', async () => {
    await open();
    fireEvent.click(steps()[3]);
    expect(dimmed().length).toBeGreaterThan(0);
    fireEvent.keyDown(tab('수집'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(tab('화면 조회'));
    expect(dimmed()).toEqual([]);
    expect(current()).toEqual([expect.stringContaining('접속')]);
    fireEvent.keyDown(tab('화면 조회'), { key: 'ArrowLeft' });
    fireEvent.keyDown(tab('수집'), { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(tab('AI 질문'));
  });

  it('changing the flow stops the playback', async () => {
    vi.useFakeTimers();
    await open();
    fireEvent.click(screen.getByRole('button', { name: '재생' }));
    fireEvent.click(tab('AI 질문'));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(current()).toEqual([expect.stringContaining('전송')]);
    expect(screen.getByRole('button', { name: '재생' })).toBeTruthy();
  });
});
