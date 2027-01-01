import { describe, expect, it } from 'vitest';
import type { Lang } from '../i18n/lang';
import { failure, NOW, report, surge } from './fixture';
import { parsePeriod } from './period';
import { tOf } from './test-words';
import { readScope } from '../chat/scope';
import { parseView } from '../chat/types';
import {
  actionFacts, appendix, askText, changeText, endName, fileName, hasNothing, headerFacts, lackingNote, pairName, summaryLines, words,
} from './text';
import type { PeriodReport } from './types';

const w = (lang: Lang, r: PeriodReport = report()) => words(r, tOf(lang), lang);
const month = parsePeriod({ type: 'month', from: '2026-11-01' }, NOW);
const totals = (current: number, prior: number | null, events = [0, 0]) => report({
  daily: { ...report().daily!, totals: {
    current: { bytes: current, retransmissions: events[0], timeouts: events[1] },
    prior: prior === null ? null : { bytes: prior, retransmissions: events[0], timeouts: events[1] },
  } },
});

describe('names', () => {
  it('are the workload, the instance, the address, or words for what is outside', () => {
    expect(['w:shop/cart', 'w:/lonely', 'i:i-0abc', 'a:10.0.0.1', 'x:AMAZON_S3'].map((c) => endName(c, tOf('ko'))))
      .toEqual(['shop/cart', 'lonely', 'i-0abc', '10.0.0.1', 'Amazon S3']);
    expect(endName('x:UNCLASSIFIED', tOf('ko'), 6)).toBe('분류되지 않은 주소 6개');
    expect(endName('x:UNCLASSIFIED', tOf('en'))).toBe('unclassified addresses');
    expect(endName('x:INTER_REGION', tOf('ko'), 6)).toBe('다른 리전');
  });

  it('join the two ends, and a workload that talks to itself is named once', () => {
    expect(pairName({ a: 'i:1', b: 'w:a/b', addresses: 0 }, tOf('ko'))).toBe('1 ↔ a/b');
    expect(pairName({ a: 'w:a/b', b: 'w:a/b', addresses: 0 }, tOf('ko'))).toBe('a/b');
  });

  it('of the files say the kind and the first day', () => {
    expect(fileName(report())).toBe('nfm-report-week-2026-12-21');
    expect(fileName({ period: month, namespace: 'shop', cluster: null }, 'traffic')).toBe('nfm-report-month-2026-11-01-shop-traffic');
    const chosen = parsePeriod({ type: 'custom', from: '2026-12-02', to: '2026-12-09' }, NOW);
    expect(fileName({ period: chosen, namespace: null, cluster: null })).toBe('nfm-report-custom-2026-12-02-2026-12-09');
    expect(fileName({ period: month, namespace: 'shop', cluster: 'GPU01' })).toBe('nfm-report-month-2026-11-01-GPU01-shop');
  });
});

describe('changeText', () => {
  it('is signed, says new for something out of nothing and nothing without a prior period', () => {
    const c = (current: number, prior: number | null) => changeText({ current, prior }, w('ko'));
    expect([c(107.7, 100), c(88, 100), c(100, 100), c(0, 100), c(100.04, 100)]).toEqual(['+7.7%', '-12.0%', '0.0%', '-100.0%', '0.0%']);
    expect([c(5, 0), c(0, 0), c(5, null)]).toEqual(['새로 생김', '0.0%', '—']);
    expect([c(1099, 100), c(1100, 100), c(123_400, 100)]).toEqual(['+999.0%', '11배', '1,234배']);
  });

  it('of a month is a change of the daily mean, but not for a rate', () => {
    const november = w('ko', report({ period: month }));
    expect(changeText({ current: 30, prior: 31 }, november)).toBe('0.0%');
    expect(changeText({ current: 30, prior: 31 }, november, { rate: true })).toBe('-3.2%');
  });
});

describe('summaryLines', () => {
  it('compares traffic, retransmissions, timeouts and cost, and names the first problem', () => {
    expect(summaryLines(w('ko'))).toEqual([
      '전송량은 24 GB이고 직전 주보다 14.3% 늘었습니다.',
      '재전송은 GB당 2.5건이고 직전 주보다 50.0% 늘었습니다.',
      '타임아웃은 GB당 0.7건이고 직전 주에는 없었습니다.',
      '예상 전송 비용은 $0.10이고 직전 주보다 42.9% 늘었습니다.',
      '기준을 넘은 통신은 1개입니다. 먼저 확인할 통신은 default/kubernetes ↔ shop/agent입니다. 타임아웃이 계속되었습니다. 모두 10,000건이며 일부 연결이 실패했을 수 있습니다.',
    ]);
    expect(summaryLines(w('en'))[0]).toBe('Traffic was 24 GB, 14.3% more than the week before.');
  });

  it('calls a change under 3% about the same', () => {
    expect(summaryLines(w('ko', totals(102.9e9, 100e9)))[0]).toBe('전송량은 102.9 GB이고 직전 주와 거의 같습니다.');
    expect(summaryLines(w('ko', totals(97.1e9, 100e9)))[0]).toContain('거의 같습니다');
    expect(summaryLines(w('ko', totals(103e9, 100e9)))[0]).toContain('3.0% 늘었습니다');
    expect(summaryLines(w('ko', totals(97e9, 100e9)))[0]).toContain('3.0% 줄었습니다');
  });

  it('compares a month by its daily mean and says so', () => {
    const r = { ...totals(60e9, 31e9), period: month };
    expect(summaryLines(w('ko', r))[0]).toBe('전송량은 60 GB이고 하루 평균으로 직전 달보다 100.0% 늘었습니다.');
    // A rate is not a sum over days.
    expect(summaryLines(w('ko', { ...totals(60e9, 31e9, [60, 0]), period: month }))[1]).toBe('재전송은 GB당 1.0건이고 직전 달보다 48.3% 줄었습니다.');
  });

  it('says only the value without a prior period, and that there were none', () => {
    const r = { ...totals(60e9, null), period: parsePeriod({ type: 'week', from: '2026-07-13' }, NOW) };
    expect(summaryLines(w('ko', r)).slice(0, 3)).toEqual(['전송량은 60 GB입니다.', '재전송은 없었습니다.', '타임아웃은 없었습니다.']);
  });

  it('says how many events there were when there is no traffic for a rate', () => {
    expect(summaryLines(w('ko', totals(0, 5e9, [0, 20_160]))).slice(1, 3)).toEqual(['재전송은 없었습니다.', '타임아웃은 20,160건입니다.']);
    expect(summaryLines(w('en', totals(0, 5e9, [7, 0]))).slice(1, 3)).toEqual(['There were 7 retransmissions.', 'There were no timeouts.']);
    // The prior period had no traffic: there is nothing to compare a rate with.
    expect(summaryLines(w('ko', totals(5e9, 0, [0, 10])))[2]).toBe('타임아웃은 GB당 2.0건입니다.');
  });

  it('says what could not be read, and that nothing was recorded', () => {
    expect(summaryLines(w('ko', report({ daily: null }))).slice(0, 1)).toEqual(['전송량, 신뢰성, 비용: 읽지 못함']);
    expect(summaryLines(w('ko', report({ actions: null }))).at(-1)).toBe('조치 항목: 읽지 못함');
    const empty = { ...totals(0, 0), actions: { problems: [], problemCount: 0, changes: [], changeCount: 0 } };
    expect(summaryLines(w('ko', empty))).toEqual(['이 기간과 범위에는 기록된 통신이 없습니다.']);
  });

  it('has the same number of sentences in both languages', () => {
    for (const r of [report(), report({ daily: null }), report({ actions: null }), totals(0, 5e9)]) {
      const [korean, english] = [summaryLines(w('ko', r)), summaryLines(w('en', r))];
      expect(english.length).toBe(korean.length);
      expect([...korean, ...english].join()).not.toMatch(/MISSING|undefined|NaN|\{/);
    }
  });
});

describe('actionFacts', () => {
  it('says each finding with its value and its threshold', () => {
    expect(actionFacts(failure, w('ko'))).toEqual([
      '타임아웃이 계속되었습니다. 모두 10,000건이며 일부 연결이 실패했을 수 있습니다.', '재전송이 GB당 1,200.5건으로 기준 10건을 넘었습니다.',
    ]);
    expect(actionFacts(surge, w('ko'))).toEqual(['전송량이 1 GB에서 9 GB로 늘었습니다.', '예상 비용이 늘었습니다. 직전 기간은 $0.01, 이번 기간은 $0.09입니다.']);
  });

  it('says that connections failed where there was no traffic', () => {
    expect(actionFacts({ ...failure, kinds: ['failure'], timeoutRate: null }, w('ko'))).toEqual(['연결 실패가 계속되었습니다. 타임아웃이 10,000건입니다.']);
  });

  it('calls a pair new or gone only when it had nothing at all in the other period', () => {
    const failed = { bytes: 0, retransmissions: 0, timeouts: 20_000 };
    expect(actionFacts({ ...surge, kinds: ['surge'], prior: failed }, w('ko'))).toEqual(['전송량이 0 B에서 9 GB로 늘었습니다.']);
    expect(actionFacts({ ...surge, kinds: ['drop'], current: failed }, w('ko'))).toEqual(['전송량이 1 GB에서 0 B로 줄었습니다.']);
  });

  it('says what is new or gone, and daily means for a month', () => {
    const none = { bytes: 0, retransmissions: 0, timeouts: 0 };
    expect(actionFacts({ ...surge, kinds: ['surge'], prior: none }, w('ko'))).toEqual(['직전 기간에 없던 통신입니다. 전송량은 9 GB입니다.']);
    expect(actionFacts({ ...surge, kinds: ['drop'], current: none }, w('ko'))).toEqual(['이번 기간에는 통신이 없습니다. 직전 기간의 전송량은 1 GB입니다.']);
    const long = { ...surge, current: { ...none, bytes: 90e9 }, prior: { ...none, bytes: 3.1e9 }, usd: { current: 9, prior: 3.1 } };
    expect(actionFacts(long, w('ko', report({ period: month })))).toEqual([
      '하루 평균 전송량이 100 MB에서 3 GB로 늘었습니다.', '하루 평균 예상 비용이 늘었습니다. 직전 기간은 $0.10, 이번 기간은 $0.30입니다.',
    ]);
  });

  it('gives the chatbot the target, the period and the findings', () => {
    expect(askText(failure, w('ko'))).toBe('2026. 12. 21.부터 2026. 12. 27.까지 default/kubernetes ↔ shop/agent 통신에서 다음 내용이 확인되었습니다. '
      + '타임아웃이 계속되었습니다. 모두 10,000건이며 일부 연결이 실패했을 수 있습니다. 재전송이 GB당 1,200.5건으로 기준 10건을 넘었습니다. 원인과 확인할 순서를 알려 주세요.');
  });

  it.each(['ko', 'en'] as const)('asks about days that the pages do not have, so the chat shows no figures of the last days (%s)', (lang) => {
    expect(readScope(askText(failure, w(lang)), parseView({}), [])).toBeNull();
  });
});

describe('with clusters', () => {
  const { coverage } = report();
  const facts = (over: Partial<PeriodReport>, lang: Lang = 'ko') =>
    Object.fromEntries(headerFacts(w(lang, report(over))).map(({ label, value }) => [label, value]));

  it('the head names the cluster, with the namespace', () => {
    expect(facts({ cluster: 'GPU01' })).toMatchObject({ 범위: '클러스터 GPU01' });
    expect(facts({ cluster: 'GPU01', namespace: 'shop' })).toMatchObject({ 범위: '클러스터 GPU01, 네임스페이스 shop' });
    expect(facts({})).toMatchObject({ 범위: '전체' });
  });

  it('says why there is nothing to compare with: the archive was there, the cluster was not', () => {
    const period = { ...report().period, prior: null };
    expect(facts({ cluster: 'GPU01', period, priorUncollected: true })['비교 기간']).toBe('없음 (직전 기간에 수집한 데이터가 없음)');
    expect(facts({ period })['비교 기간']).toContain('아카이브 시작일');
  });

  it('names the clusters that were not compared', () => {
    const note = (over: Partial<PeriodReport>, lacking?: string[]) =>
      lackingNote(w('ko', report({ ...over, coverage: { ...coverage!, ...(lacking ? { lacking } : {}) } })));
    expect(note({}, ['GPU01', 'mesh'])).toBe('데이터가 부족해 통신별 변화를 비교하지 않은 클러스터: GPU01, mesh. 합계의 변화에는 이번 기간에 새로 수집한 통신이 들어 있을 수 있습니다.');
    expect(note({ cluster: 'GPU01' }, ['GPU01'])).toBe('이번 기간이나 직전 기간의 데이터가 부족해 통신별 변화는 비교하지 않았습니다.');
    const period = { ...report().period, prior: null };
    expect(note({ period }, ['GPU01'])).toBe('이번 기간의 데이터가 부족한 클러스터: GPU01');
    expect(note({ period, cluster: 'GPU01' }, ['GPU01'])).toBeNull(); // the other note says how much is missing
    expect([note({}, []), note({}), lackingNote(w('ko', report({ coverage: null })))]).toEqual([null, null, null]);
  });

  it('the appendix explains the @ where names have it', () => {
    const lines = (r: PeriodReport) => appendix(w('ko', r)).flatMap((part) => part.lines).filter((line) => line.includes('@'));
    expect(lines(report())).toEqual([]);
    const pairs = report().pairs!;
    expect(lines(report({ pairs: { ...pairs, cost: [{ ...pairs.cost[0], b: 'w:shop/db@GPU01' }] } }))).toEqual(['이름에서 @ 뒤는 EKS 클러스터입니다.']);
  });

  it('a cluster that was not collected in the period has no report', () => {
    const received = (n: number) => ({ ...coverage!, buckets: { ...coverage!.buckets, current: { received: n, expected: 2016 } } });
    expect(hasNothing(report({ cluster: 'GPU01', coverage: received(0) }))).toBe(true);
    expect([hasNothing(report({ cluster: 'GPU01', coverage: received(1) })), hasNothing(report({ cluster: 'GPU01', coverage: null })),
      hasNothing(report({ coverage: received(0) }))]).toEqual([false, false, false]);
  });
});
