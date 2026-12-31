import { describe, expect, it } from 'vitest';
import { mentionsNamespace, readScope } from './scope';
import { parseHint, parseView } from './types';

const view = parseView({ range: '3h', namespace: 'shop', category: 'INTER_AZ' });
const names = ['default', 'kube-system', 'monitoring', 'shop', 'team-a'];
const read = (question: string) => readScope(question, view, names);
const range = (question: string) => read(question)?.range ?? null;

describe('the range of a question', () => {
  it('is that of the page when the question names none', () => {
    expect(read('재전송이 가장 많은 경로는 어디인가요?'))
      .toEqual({ range: '3h', rangeNamed: false, namespace: 'shop', category: 'INTER_AZ' });
    expect(range('지금 확인할 문제가 있나요?')).toBe('3h');
  });

  it.each([
    ['최근 15분 동안의 전송량', '15m'], ['최근 1시간 재전송', '1h'], ['한 시간 동안', '1h'], ['3시간 이내', '3h'],
    ['지난 24시간 비용', '24h'], ['오늘 가장 많은 통신', '24h'], ['하루 동안', '24h'], ['최근 7일', '7d'],
    ['일주일 동안의 변화', '7d'], ['최근 1주', '7d'],
    ['in the last 15 minutes', '15m'], ['over the past hour', '1h'], ['last 3 hours', '3h'], ['past 24 hours', '24h'],
    ['today', '24h'], ['this week', '7d'], ['in the last 7 days', '7d'],
    // Compared with the period before.
    ['어제보다 늘어난 통신', '24h'], ['지난주보다 비용이 늘었나요?', '7d'], ['compared to yesterday', '24h'],
    ['최근 1시간과 직전 1시간', '1h'],
  ])('%s is %s', (question, want) => {
    expect(read(question)).toMatchObject({ range: want, rangeNamed: true });
  });

  it.each([
    ['최근 30분', '1h'], ['최근 2시간', '3h'], ['지난 6시간', '24h'], ['최근 3일', '7d'], ['last 90 minutes', '3h'],
  ])('%s takes the next longer range of the pages: %s', (question, want) => expect(range(question)).toBe(want));

  it.each([
    '어제 재전송이 많았던 경로', '지난주 비용', '지난달 비용', '최근 30일', '최근 2주', '이번 달 비용', '12월 28일의 전송량',
    '2026-12-28 상황', '오전 9시에 무슨 일이 있었나요?', '14:30에 끊긴 통신',
    'what happened yesterday?', 'last month', 'last 30 days', 'at 9 am',
    '2026. 12. 21.부터 2026. 12. 27.까지 7일 중 7일', 'Dec 21, 2026', 'on December 21', '12/21/2026', '2026/12/21',
    '최근 1시간과 24시간을 비교해 주세요',
  ])('there are no figures for: %s', (question) => expect(read(question)).toBeNull());

  it('does not take other numbers for a period', () => {
    expect(range('Pod 3개의 재전송 13.0/GB, 전송량 900 MB, p95')).toBe('3h');
    expect(range('10.0.1.15와 통신하는 대상')).toBe('3h');
    expect(range('checkout-7d9f8b6c5d-1h2kp의 상태')).toBe('3h');
    for (const question of ['10.0.1.1 주소의 상태', '10.21.12.27과 통신하는 대상', '2026.12 버전', 'maybe 5 retransmissions', 'mark 10 nodes', '상위 5 분석', '비용이 10 달러를 넘나요?', '많이 사용한 주요 통신', '오래 통신한 시간',
      '재전송 3 시도', '상위 3 일반 통신']) expect(range(question), question).toBe('3h');
  });
});

describe('the namespace of a question', () => {
  it.each([
    ['team-a의 재전송', 'team-a'], ['kube-system 상태는?', 'kube-system'],
    ['monitoring 네임스페이스의 전송량', 'monitoring'], ['네임스페이스 default에서 많은 통신', 'default'],
    ['the namespace monitoring', 'monitoring'], ['traffic of the default namespace', 'default'],
    ['네임스페이스 전체에서 가장 많은 통신', 'all'], ['모든 네임스페이스', 'all'], ['across all namespaces', 'all'],
    ['네임스페이스별 비용', 'all'], ['비용이 가장 큰 네임스페이스는?', 'all'], ['which namespace costs the most?', 'all'],
  ])('%s is %s', (question, want) => expect(read(question)?.namespace).toBe(want));

  it('an ordinary word that is also a namespace does not filter', () => {
    expect(read('Is the default threshold too low?')?.namespace).toBe('shop');
    expect(read('Is monitoring healthy?')?.namespace).toBe('shop');
    expect(read('my-kube-system-2에서')?.namespace).toBe('shop');
  });

  it('two names cannot be served by one filter', () => {
    expect(read('team-a와 kube-system을 비교해 주세요')).toBeNull();
  });

  it('knows whether the question is about namespaces', () => {
    expect(mentionsNamespace('어떤 네임스페이스가')).toBe(true);
    expect(mentionsNamespace('Which namespace')).toBe(true);
    expect(mentionsNamespace('어떤 Pod가')).toBe(false);
  });
});

describe('what the page sends', () => {
  it('a missing or wrong view gets the defaults of the pages', () => {
    const defaults = { range: '1h', namespace: 'all', category: 'all', retrans: 10, timeout: 5, sigma: 3 };
    expect(parseView(undefined)).toEqual(defaults);
    expect(parseView({ range: '2y', namespace: 7, retrans: -1, timeout: 'x', sigma: Infinity })).toEqual(defaults);
    expect(parseView({ range: '24h', namespace: 'a', category: 'INTER_VPC', retrans: 20, timeout: 8, sigma: 2 }))
      .toEqual({ range: '24h', namespace: 'a', category: 'INTER_VPC', retrans: 20, timeout: 8, sigma: 2 });
  });

  it('a hint needs a known kind', () => {
    expect(parseHint(undefined)).toBeNull();
    expect(parseHint({ kind: 'drop table' })).toBeNull();
    expect(parseHint({ kind: 'cost' })).toEqual({ kind: 'cost', deep: false });
    expect(parseHint({ kind: 'workload', deep: true, focus: ['a/b', 3, '', 'c', 'd', 'e', 'f'] }))
      .toEqual({ kind: 'workload', deep: true, focus: ['a/b', 'c', 'd', 'e'] });
  });
});

describe('the category of a question', () => {
  it.each([
    ['AZ 간 데이터 전송 비용이 가장 높은 경로', 'INTER_AZ'], ['가용 영역 간 전송량', 'INTER_AZ'], ['cross-AZ traffic', 'INTER_AZ'],
    ['같은 AZ 안의 통신', 'INTRA_AZ'], ['VPC 간 비용', 'INTER_VPC'], ['traffic between VPCs', 'INTER_VPC'],
    ['리전 간 전송량', 'INTER_REGION'], ['S3로 나가는 전송량', 'AMAZON_S3'], ['DynamoDB 전송량', 'AMAZON_DYNAMODB'],
    ['AZ 간 비용과 VPC 간 비용 중 어느 쪽이 큰가요?', 'all'], ['범주별 비용', 'all'],
  ])('%s is %s', (question, want) => expect(readScope(question, parseView({}), names)?.category).toBe(want));

  it('is that of the page when the question names none', () => {
    expect(read('AZ별 전송량')?.category).toBe('INTER_AZ');
    expect(read('범주별 비용')?.category).toBe('all');
    expect(read('AZ 간격')?.category).toBe('INTER_AZ');
  });
});
