// The parts of the page that say in words what the drawing shows.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { clockTime } from '@/lib/format';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import { FLOWS } from '@/lib/system-map/map';
import { collectState, traceState, type SystemPayload } from '@/lib/system-map/state';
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
};

afterEach(cleanup);
const show = (ui: React.ReactNode, lang: 'ko' | 'en' = 'ko') =>
  render(<LanguageProvider initialLang={lang}>{ui}</LanguageProvider>);
const rows = () => screen.getAllByRole('row').slice(1).map((r) =>
  [...r.querySelectorAll('th, td')].map((c) => c.textContent));

describe('StepDetail', () => {
  it('the detail of a step shows its text, its values, where they come from and when they were read', () => {
    show(<StepDetail flow="collect" view={collectState(payload, false)} step="archive" checkedAt={CHECKED} />);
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

  it('shows the note of a step, and no time when nothing was read', () => {
    const late = { ...payload, collect: { ...payload.collect, ageSeconds: 1500 } };
    show(<StepDetail flow="collect" view={collectState(late, false)} step="query" checkedAt={null} />, 'en');
    const text = screen.getByTestId('step-detail').textContent!;
    expect(text).toContain('Not available');
    expect(text).toContain('60/60, 332 rows');
    expect(text).toContain('As of the last collection');
    expect(text).toContain('Collection record in DynamoDB');
    expect(text).not.toContain('Read at');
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
    ]);
    expect(screen.getByTestId('segment-table').textContent).toContain('쓰지 않음: 브라우저, CloudFront, ALB, 앱 (EKS Pod), '
      + 'Cognito, Bedrock, AgentCore Gateway, 네트워크 도구, NFM 도구, 흐름 조회 도구, CloudWatch, Athena');
  });

  it('lists the optional paths of a page load on their own', () => {
    show(<SegmentTable flow="trace" view={traceState({ status: 'idle' })} />);
    const all = rows();
    expect(all).toHaveLength(new Set(FLOWS.trace.steps.flatMap((s) => s.nodes)).size + 2);
    expect(all[0]).toEqual(['브라우저', '아직 측정하지 않음', '']);
    expect(all).toContainEqual(['Cognito', '쓰지 않음', '선택 경로']);
    expect(all).toContainEqual(['Athena', '쓰지 않음', '선택 경로']);
    expect(screen.getByText(/^쓰지 않음: /).textContent).not.toContain('Athena');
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
      `${clockTime(history[0].cycleTs)} 60/60`,
      `${clockTime(history[1].cycleTs)} 45/60`,
      `${clockTime(history[2].cycleTs)} 0/0`,
    ]);
    const heights = (i: number) => [...items[i].querySelectorAll<HTMLElement>('[style]')].map((e) => e.style.height);
    expect(heights(0)).toEqual(['100%']);
    expect(heights(1)).toEqual(['25%', '75%']);
    expect(heights(2)).toEqual([]);
  });

  it('says so when no collection is recorded yet', () => {
    show(<CycleBars history={[]} />);
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByText('아직 데이터가 없습니다')).toBeTruthy();
  });
});
