import { describe, expect, it } from 'vitest';
import type { Lang } from '../i18n/lang';
import { failure, NOW, report, surge } from './fixture';
import { reportMarkdown } from './markdown';
import { parsePeriod } from './period';
import { reportTables, tableCsv, type Table } from './tables';
import { tOf } from './test-words';
import { words } from './text';
import type { Action, PeriodReport } from './types';

const tables = (r: PeriodReport = report(), lang: Lang = 'ko') => reportTables(words(r, tOf(lang), lang));
const texts = (t: Table) => t.rows.map((row) => t.columns.map((c) => row[c.key].text));
const markdown = (r: PeriodReport = report(), lang: Lang = 'ko') => reportMarkdown(words(r, tOf(lang), lang));

describe('the tables', () => {
  it('put this period, the prior one and the change side by side', () => {
    expect(texts(tables().categories)).toEqual([
      ['AZ 내부', '14 GB', '14 GB', '0.0%', '58.3%'], ['AZ 간', '10 GB', '7 GB', '+42.9%', '41.7%'], ['합계', '24 GB', '21 GB', '+14.3%', '100.0%'],
    ]);
    expect(texts(tables().namespaces)).toEqual([
      ['shop', '20 GB', '10 GB', '+100.0%', '2.0', '0.5'], ['네임스페이스 없음', '4 GB', '0 B', '새로 생김', '5.0', '1.8'],
    ]);
    expect(texts(tables().traffic)).toEqual([['shop/cart ↔ shop/db', '12.3 GB', '1 GB', '12배']]);
    expect(texts(tables().retransmissions)).toEqual([['1 ↔ 분류되지 않은 주소 6개'.replace('1', 'i-1'), '50', '40', '+25.0%', '50.0']]);
  });

  it('price the billed categories and say how to save', () => {
    expect(texts(tables().costCategories)).toEqual([['AZ 간', '10 GB', '$0.10', '$0.07', '+42.9%'], ['합계', '10 GB', '$0.10', '$0.07', '+42.9%']]);
    // With the traffic that is billed, not with all of the pair: 12 GB at $0.01.
    expect(texts(tables().cost)[0]).toEqual(['shop/cart ↔ shop/db', 'AZ 간', '$0.12', '$0', '새로 생김', '12 GB']);
    expect(tables().cost.columns.at(-1)?.header).toBe('과금 전송량');
    expect(tables().cost.note).toBe('줄이는 방법: 같은 AZ에 두는 방안 검토 (AZ 간 전송 비용)');
  });

  it('have the reliability of both periods, and never 0 for a value that is not known', () => {
    expect(texts(tables().quality)).toEqual([
      ['재전송 횟수', '60', '35', '+71.4%'], ['GB당 재전송', '2.5', '1.7', '+50.0%'],
      ['타임아웃 횟수', '17', '0', '새로 생김'], ['GB당 타임아웃', '0.7', '0.0', '새로 생김'],
      ['RTT 중앙값', '25 µs', '26 µs', '-2.3%'], ['RTT p95', '30 µs', '30 µs', '0.0%'], ['NHI가 이상을 알린 시간', '0시간', '2시간', '-100.0%'],
    ]);
    const unread = texts(tables(report({ cloudwatch: null })).quality);
    expect(unread.slice(4)).toEqual([
      ['RTT 중앙값', '읽지 못함', '읽지 못함', '—'], ['RTT p95', '읽지 못함', '읽지 못함', '—'], ['NHI가 이상을 알린 시간', '읽지 못함', '읽지 못함', '—'],
    ]);
    const scoped = tables(report({ cloudwatch: 'scoped', namespace: 'shop' })).quality;
    expect([scoped.rows.length, scoped.note]).toEqual([4, 'RTT와 NHI는 모니터마다 측정하므로 네임스페이스 리포트에는 없습니다.']);
  });

  it('have no rate without traffic', () => {
    const r = report();
    r.daily!.totals.current = { bytes: 0, retransmissions: 0, timeouts: 20_160 };
    expect(texts(tables(r).quality).slice(2, 4)).toEqual([['타임아웃 횟수', '20,160', '0', '새로 생김'], ['GB당 타임아웃', '—', '0.0', '—']]);
  });

  it('have a row for every day, with a dash where nothing was recorded', () => {
    const days = texts(tables().daily);
    expect(days[0]).toEqual(['12. 21.', '1 GB', '12. 14.', '3 GB', '-66.7%', '10.0', '0.0']);
    expect(days[3]).toEqual(['12. 24.', '—', '12. 17.', '3 GB', '—', '—', '—']);
  });

  it('have the longer of two months', () => {
    const day = (d: number, m: string) => ({ day: `2026-${m}-${String(d).padStart(2, '0')}`, counts: null });
    const r = report({ period: parsePeriod({ type: 'month', from: '2026-11-01' }, NOW) });
    r.daily!.days = { current: Array.from({ length: 30 }, (_, i) => day(i + 1, '11')), prior: Array.from({ length: 31 }, (_, i) => day(i + 1, '10')) };
    expect(texts(tables(r).daily)[30].slice(0, 3)).toEqual(['', '—', '10. 31.']);
    expect(tables(r).categories.columns.map((c) => c.header)).toContain('변화 (하루 평균)');
    expect(tables(r).daily.columns.map((c) => c.header)).toContain('변화'); // two single days
    expect(markdown(r)).toContain('변화는 하루 평균으로 계산했습니다.');
    expect(markdown()).not.toContain('하루 평균으로 계산했습니다.');
  });

  it('list the action items with their state, times and days', () => {
    expect(texts(tables().problems)).toEqual([[
      '위험', 'default/kubernetes ↔ shop/agent', '타임아웃이 계속되었습니다. 모두 10,000건이며 일부 연결이 실패했을 수 있습니다. 재전송이 GB당 1,200.5건으로 기준 10건을 넘었습니다.',
      '직전 기간에도 기준을 넘음', '2026. 12. 21. 00:00', '2026. 12. 27. 23:55', '7일 중 7일',
    ]]);
    expect(texts(tables().changes)[0][0]).toBe('shop/cart ↔ 분류되지 않은 주소 6개');
    const ended = report({ actions: { problems: [{ ...failure, ended: true, sinceBefore: false }], problemCount: 20, changes: [surge], changeCount: 9 } });
    expect(texts(tables(ended).problems)[0][3]).toBe('끝남, 이번 기간에 시작');
    const state = (over: Partial<Action>) =>
      texts(tables(report({ actions: { problems: [{ ...failure, sinceBefore: null, ...over }], problemCount: 1, changes: [], changeCount: 0 } })).problems)[0][3];
    expect([state({ ended: true }), state({ ended: false })]).toEqual(['끝남', '']);
    expect([tables(ended).problems.note, tables(ended).changes.note]).toEqual([
      '20개 중 1개를 표시했습니다. 나머지는 네트워크 분석(최근 7일)이나 히스토리에서 확인하세요.', '9개 중 1개를 표시했습니다.',
    ]);
    expect(tables().problems.note).toBeUndefined();
  });

  it('list the missing times', () => {
    const from = Date.parse('2026-12-21T05:00:00Z');
    const r = report();
    r.coverage = { ...r.coverage!, gaps: [{ from, buckets: 14, until: from + 70 * 60_000 }], gapCount: 3 };
    expect(texts(tables(r).gaps)).toEqual([['2026. 12. 21. 14:00', '2026. 12. 21. 15:10', '1시간 10분']]);
    expect(tables(r).gaps.note).toBe('빠진 구간 3개 중 긴 것 1개를 표시했습니다.');
    expect(tables().gaps).toMatchObject({ rows: [], empty: '빠진 시간이 없습니다.' });
    expect(texts(tables().monitors)).toEqual([['monitor-one', '2,016']]);
  });

  it('say that a part could not be read, each for itself', () => {
    const t = tables(report({ pairs: null }));
    expect(Object.values(t).filter((x) => x.missing).map((x) => x.id)).toEqual(['traffic', 'retransmissions', 'timeouts', 'cost']);
    expect(Object.values(tables(report({ daily: null }))).filter((x) => x.missing).map((x) => x.id)).toEqual(['daily', 'categories', 'costCategories']);
    expect(texts(tables(report({ daily: null })).quality)[0]).toEqual(['재전송 횟수', '읽지 못함', '읽지 못함', '—']);
  });

  it('warn beside the changes when data is missing', () => {
    const r = report();
    r.coverage = { ...r.coverage!, buckets: { current: { received: 1900, expected: 2016 }, prior: { received: 2016, expected: 2016 } } };
    expect(tables(r).categories.columns.map((c) => c.header)).toContain('변화 (비교에 주의)');
    r.coverage.buckets.current.received = 1920; // 95.2%
    expect(tables(r).categories.columns.map((c) => c.header)).toContain('변화');
  });
});

describe('the CSV files', () => {
  it('have the numbers as they are and the units in the head', () => {
    const [head, row] = tableCsv(tables().traffic).split('\r\n');
    expect(head).toBe('통신,이번 기간 (bytes),직전 기간 (bytes),변화 (%)');
    const [pair, current, prior, change] = row.split(',');
    expect([pair, current, prior]).toEqual(['shop/cart ↔ shop/db', '12345678901', '1000000000']);
    expect(Number(change)).toBeCloseTo(1134.5678901, 6);
    expect(tableCsv(tables().cost).split('\r\n')[1]).toContain(',0.12345,0,새로 생김,12000000000');
    expect(tableCsv(tables().daily).split('\r\n')[1]).toMatch(/^2026-12-21,1000000000,2026-12-14,3000000000,-66\.6/);
    expect(tableCsv(tables().problems).split('\r\n')[1]).toContain('2026-12-21T00:00+09:00,2026-12-27T23:55+09:00,7');
  });
});

describe('the Markdown file', () => {
  it('has the whole document in the order of the page', () => {
    const text = markdown();
    expect(text.split('\n').filter((l) => /^##? /.test(l))).toEqual([
      '# 네트워크 운영 리포트', '## 요약', '## 조치 항목', '## 전송량', '## 신뢰성', '## 비용', '## 부록',
    ]);
    expect(text).toContain('- 기간: 2026. 12. 21.부터 2026. 12. 27.까지');
    expect(text).toContain('| AZ 내부 | 14 GB | 14 GB | 0.0% | 58.3% |');
    expect(text).toContain('이 기간의 하루 평균으로 계산한 월 예상 비용(30일)은 $0.43입니다.');
    expect(text).toMatch(/### 타임아웃 상위 10개\n\n해당하는 항목이 없습니다\n/);
  });

  it('keeps a table whole when a name has its separator', () => {
    const r = report();
    r.namespaces!.top[0].namespace = 'a|b';
    expect(markdown(r)).toContain('| a\\|b | 20 GB |');
  });

  it.each(['ko', 'en'] as const)('has every text in %s', (lang) => {
    const broken = report({ daily: null, pairs: null, namespaces: null, coverage: null, actions: null, cloudwatch: null });
    for (const r of [report(), broken, report({ cloudwatch: 'scoped', namespace: 'shop' }), report({ period: parsePeriod({ type: 'week', from: '2026-07-13' }, NOW) })]) {
      expect(markdown(r, lang)).not.toMatch(/MISSING|undefined|NaN|\{\w+\}|\[object/);
    }
    expect(markdown(broken, lang)).toContain(tOf(lang)('report.notRead'));
  });
});
