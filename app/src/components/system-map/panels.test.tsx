// The parts of the page that say in words what the drawing shows.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { clockTime, shortDate } from '@/lib/format';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import { FLOWS } from '@/lib/system-map/map';
import { askState, collectState, traceState, type SystemPayload } from '@/lib/system-map/state';
import { CycleBars } from './CycleBars';
import { SegmentTable } from './SegmentTable';
import { StepDetail } from './StepDetail';

const CHECKED = '2026-12-30T03:08:20Z';
const stats = { started: 60, succeeded: 60, failed: 0, throttled: 0, rows: 332 };
const payload: SystemPayload = {
  checkedAt: CHECKED,
  collect: { cycleTs: '2026-12-30T03:05:00Z', ageSeconds: 200, stats },
  history: [],
  archive: { errors: 2, iteratorAgeMs: 3000, incomingRecords: 0, freshnessSeconds: 330 },
  judge: { cycleTs: '2026-12-30T03:05:00Z', sending: false, waitingSince: null, lastMessageAt: null },
};

afterEach(cleanup);
const show = (ui: React.ReactNode, lang: 'ko' | 'en' = 'ko') =>
  render(<LanguageProvider initialLang={lang}>{ui}</LanguageProvider>);
const rows = () => screen.getAllByRole('row').slice(1).map((r) =>
  [...r.querySelectorAll('th, td')].map((c) => c.textContent));

describe('StepDetail', () => {
  it('the detail of a step shows its text, its values, where they come from and when they were read', () => {
    show(<StepDetail flow="collect" view={collectState(payload, false)} step="archive" at={CHECKED} />);
    const detail = screen.getByTestId('step-detail');
    expect(within(detail).getByRole('heading').textContent).toBe('4. 보관');
    expect(detail.textContent).toContain('변환 Lambda가 DynamoDB의 변경을 Firehose로 보내고');
    expect(detail.textContent).toContain('실패');
    const value = (term: string) => within(detail).getByText(term, { selector: 'dt' }).nextElementSibling!.textContent;
    expect(value('변환 Lambda')).toBe('오류 2건');
    expect(value('Firehose')).toBe('0건 수신');
    expect(value('S3 보관소')).toBe('최대 330초 대기');
    expect(value('값의 출처')).toBe('CloudWatch 지표, 최근 15분');
    expect(value('조회 시각')).toBe(clockTime(CHECKED));
    // Its value belongs to the step before and does not come from CloudWatch.
    expect(within(detail).queryByText('DynamoDB', { selector: 'dt' })).toBeNull();
  });

  it.each([['judge', '5. 판정', '판정 Lambda', '3분 전'], ['notify', '6. 메시지', 'SNS', '꺼짐']])(
    'the step %s names the record of the incidents as its source', (step, title, part, value) => {
      show(<StepDetail flow="collect" view={collectState(payload, false)} step={step} at={CHECKED} />);
      const detail = screen.getByTestId('step-detail');
      expect(within(detail).getByRole('heading').textContent).toBe(title);
      const facts = [...detail.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling!.textContent]);
      expect(facts.slice(0, 2)).toEqual([[part, value], ['값의 출처', 'DynamoDB의 이상 이력 기록']]);
    });

  it('shows the note of a step, and no time when nothing was read', () => {
    const late = { ...payload, collect: { ...payload.collect, ageSeconds: 1500 } };
    show(<StepDetail flow="collect" view={collectState(late, false)} step="query" at={null} />, 'en');
    const text = screen.getByTestId('step-detail').textContent!;
    expect(text).toContain('Not available');
    expect(text).toContain('60/60, 332 rows');
    expect(text).toContain('As of the last collection');
    expect(text).toContain('Collection record in DynamoDB');
    expect(text).not.toContain('Read at');
  });

  it('what comes back to the browser is a value of the step that brings it back, not of the first one', () => {
    const terms = () => [...screen.getByTestId('step-detail').querySelectorAll('dt')].map((dt) =>
      [dt.textContent, dt.nextElementSibling!.textContent]);
    const answered = askState([{ type: 'sent', at: 0 }, { type: 'chunk', at: 2100 },
      { type: 'done', at: 16_800, model: 'm', usedTools: [] }]);
    const loaded = traceState({ status: 'done', totalMs: 312, pop: 'ICN57-P1', server: {
      serverMs: 240, record: { ok: true, ms: 9 }, flows: { ok: true, ms: 31, cached: false },
      cloudwatch: { ok: true, ms: 220, cached: false } } });

    show(<StepDetail flow="ask" view={answered} step="send" at={null} />);
    expect(terms().map(([term]) => term)).toEqual(['값의 출처']);
    cleanup();
    show(<StepDetail flow="ask" view={answered} step="answer" at={null} />);
    expect(terms()[0]).toEqual(['브라우저', '16.8초']);
    cleanup();
    show(<StepDetail flow="trace" view={loaded} step="connect" at={null} />);
    expect(terms().slice(0, 3)).toEqual(
      [['CloudFront', '위치 ICN57-P1'], ['ALB', '네트워크 72 ms'], ['앱 (EKS Pod)', '서버 240 ms']]);
    cleanup();
    show(<StepDetail flow="trace" view={loaded} step="respond" at={null} />);
    expect(terms()[0]).toEqual(['브라우저', '312 ms']);
  });
});

describe('SegmentTable', () => {
  it('the table names every segment of the flow with its state in words', () => {
    show(<SegmentTable flow="collect" view={collectState(payload, false)} />);
    expect(rows()).toEqual([
      ['스케줄러', '정상', ''],
      ['수집 Lambda', '정상', '3분 전'],
      ['NFM 에이전트', '확인할 수 없음', ''],
      ['Network Flow Monitor', '정상', '60/60, 332행'],
      ['DNS 로그', '확인할 수 없음', ''],
      ['DynamoDB', '정상', '완료'],
      ['변환 Lambda', '실패', '오류 2건'],
      ['Firehose', '지연', '0건 수신'],
      ['S3 보관소', '정상', '최대 330초 대기'],
      ['판정 Lambda', '정상', '3분 전'],
      ['SNS', '쓰지 않음', '꺼짐'],
    ]);
    expect(screen.getByTestId('segment-table').textContent).toContain('이 흐름에서 상태를 표시하지 않음: 브라우저, CloudFront, '
      + 'ALB, 앱 (EKS Pod), Cognito, Bedrock, AgentCore Gateway, 네트워크 도구, NFM 도구, 흐름 조회 도구, CloudWatch, Athena');
  });

  it('lists the optional paths of a page load on their own', () => {
    show(<SegmentTable flow="trace" view={traceState({ status: 'idle' })} />);
    const all = rows();
    expect(all).toHaveLength(new Set(FLOWS.trace.steps.flatMap((s) => s.nodes)).size + 2);
    expect(all[0]).toEqual(['브라우저', '아직 측정하지 않음', '']);
    expect(all).toContainEqual(['Cognito', '쓰지 않음', '선택 경로']);
    expect(all).toContainEqual(['Athena', '쓰지 않음', '선택 경로']);
    expect(screen.getByText(/^이 흐름에서 상태를 표시하지 않음: /).textContent).not.toContain('Athena');
  });

  // The tools of a question read DynamoDB, CloudWatch and Athena; the drawing does not follow them there.
  it.each([['ko', '쓰지 않음'], ['en', 'Not used']] as const)(
    'does not say of the services that the tools read that they are not used (%s)', (lang, notUsed) => {
      show(<SegmentTable flow="ask" view={askState([])} />, lang);
      const text = screen.getByTestId('segment-table').textContent!;
      for (const name of ['DynamoDB', 'CloudWatch', 'Athena']) expect(text).toContain(name);
      expect(text).not.toContain(notUsed);
    });

  it('a tool name may break after its underscores', () => {
    const calling = askState([{ type: 'sent', at: 0 }, { type: 'status', stage: 'tool:nfm-mcp-target___get_network_health', at: 9 }]);
    show(<SegmentTable flow="ask" view={calling} />);
    expect(rows()).toContainEqual(['NFM 도구', '진행 중', 'get_network_health']);
    const cell = screen.getByText('get_network_health', { selector: 'td' });
    expect(cell.innerHTML).toBe('get_<wbr>network_<wbr>health');
  });
});

describe('CycleBars', () => {
  it('CycleBars gives time and succeeded/started of each cycle as text', () => {
    const history = [
      { cycleTs: '2026-12-30T02:55:00Z', stats },
      { cycleTs: '2026-12-30T03:00:00Z', stats: { ...stats, succeeded: 45, failed: 15 } },
      { cycleTs: '2026-12-30T03:05:00Z', stats: { ...stats, started: 0, succeeded: 0 } },
    ];
    show(<CycleBars history={history} />);
    const items = screen.getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual([
      `${shortDate(history[0].cycleTs, 'ko')} ${clockTime(history[0].cycleTs)} 60/60`,
      `${clockTime(history[1].cycleTs)} 45/60`,
      `${clockTime(history[2].cycleTs)} 0/0`,
    ]);
    const heights = (i: number) => [...items[i].querySelectorAll<HTMLElement>('[style]')].map((e) => e.style.height);
    expect(heights(0)).toEqual(['100%']);
    expect(heights(1)).toEqual(['25%', '75%']);
    expect(heights(2)).toEqual([]);
  });

  const barsOf = (...times: string[]) => {
    show(<CycleBars history={times.map((cycleTs) => ({ cycleTs, stats }))} />);
    return screen.getAllByRole('listitem').map((i) => i.textContent);
  };

  it('marks a gap of more than 900 s between two collections, with its length', () => {
    expect(barsOf('2026-12-30T03:00:00Z', '2026-12-30T03:15:00Z', '2026-12-30T03:30:01Z', '2026-12-30T03:35:01Z'))
      .toEqual([
        expect.stringMatching(/ 60\/60$/), `${clockTime('2026-12-30T03:15:00Z')} 60/60`,
        '15분 공백',
        `${clockTime('2026-12-30T03:30:01Z')} 60/60`, `${clockTime('2026-12-30T03:35:01Z')} 60/60`,
      ]);
    expect(screen.getByText(/15분 넘게 수집이 없던 구간은 공백으로/)).toBeTruthy();
  });

  it('shows the date where it differs from the bar before', () => {
    // Local noon and midnight, whatever the time zone of the machine is.
    const local = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
    expect(barsOf(local(29, 23), local(30, 0), local(30, 1))).toEqual([
      '12. 29. 23:00 60/60', '60분 공백', '12. 30. 00:00 60/60', '60분 공백', '01:00 60/60']);
    cleanup();
    show(<CycleBars history={[{ cycleTs: local(30, 0), stats }]} />, 'en');
    expect(screen.getByRole('listitem').textContent).toBe('Dec 30 00:00 60/60');
  });

  it('says so when no collection is recorded yet', () => {
    show(<CycleBars history={[]} />);
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByText('아직 데이터가 없습니다')).toBeTruthy();
  });
});
