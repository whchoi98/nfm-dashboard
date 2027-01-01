import { describe, expect, it } from 'vitest';
import { translator } from '../i18n/translate';
import { escapeMarkdown, figuresMarkdown, figureText, figureView } from './figure-text';
import type { Figures, FigureUnit, FigureValue } from './types';

const ko = translator('ko');
const en = translator('en');

describe('figureText', () => {
  it.each<[FigureUnit, FigureValue, string, string]>([
    ['label', 'shop/api → unknown', 'shop/api → 알 수 없음', 'shop/api → unknown'],
    ['label', '', '—', '—'],
    ['text', '60/60', '60/60', '60/60'],
    ['card', { id: 'ns:c/shop/api', box: { kind: 'namespace', name: 'shop', cluster: 'c' }, name: 'api' }, 'shop/api', 'shop/api'],
    ['card', { id: 'out:AMAZON_S3', box: { kind: 'outside', name: null, cluster: null }, name: 'AMAZON_S3' }, 'Amazon S3', 'Amazon S3'],
    // Only where several clusters have the name.
    ['card', { id: 'ns:c/shop/api', box: { kind: 'namespace', name: 'shop', cluster: 'c' }, name: 'api', cluster: 'c' }, 'shop/api@c', 'shop/api@c'],
    ['card', { id: 'ns:/shop/api', box: { kind: 'namespace', name: 'shop', cluster: null }, name: 'api', cluster: null },
      'shop/api (클러스터 확인 안 됨)', 'shop/api (cluster not known)'],
    ['status', 'danger', '위험', 'Critical'], ['status', 'ok', '정상', 'OK'],
    ['clusterState', 'empty', '자료 없음', 'No data'],
    ['category', 'INTER_AZ', 'AZ 간', 'Between AZs'],
    ['severity', 'critical', '위험', 'Critical'],
    ['signals', [
      { kind: 'retrans', metric: 'RETRANSMISSIONS', severity: 'critical', value: 13, baseline: 10, changePct: null },
      { kind: 'nhi', metric: null, severity: 'warn', value: null, baseline: null, changePct: null },
    ], '재전송 13.0/GB, 기준 10.0/GB; 모니터 상태 저하', ''],
    ['health', 0, '정상', 'Healthy'], ['health', 1, '저하', 'Degraded'], ['health', null, '알 수 없음', 'unknown'],
    ['bytes', 1_534_000_000, '1.5 GB', '1.5 GB'], ['count', 1254, '1,254', '1,254'],
    ['perGb', 5025.31, '5,025.3', '5,025.3'], ['rate', 39.34, '39.3/GB', '39.3/GB'],
    ['micros', 1500, '1.5 ms', '1.5 ms'], ['millis', 0.079909, '0.08 ms', '0.08 ms'],
    ['usd', 4.87, '$4.87', '$4.87'], ['usd', 0.005, '0.01달러 미만', ''], ['share', 0.256, '25.6%', '25.6%'],
    ['change', 66.94, '66.9% 증가', ''], ['change', -12, '12.0% 감소', ''], ['change', 0, '변화 없음', ''], ['change', null, '신규', 'New'],
    ['age', 104, '1분 전', ''], ['time', '2026-12-31T00:56:19.078Z', '2026. 12. 31. 00:56', ''],
    ['ends', { a: 'w:shop/web', b: 'x:AMAZON_S3', addresses: 2 }, 'shop/web ↔ Amazon S3', 'shop/web ↔ Amazon S3'],
    ['ends', { a: 'w:data/kafka', b: 'w:data/kafka', addresses: 0 }, 'data/kafka', 'data/kafka'],
    ['anomaly', { kind: 'retrans', metric: 'RETRANSMISSIONS', value: 13, baseline: 10 }, '재전송 13.0/GB, 기준 10', ''],
    ['flag', 1, '예', 'Yes'], ['flag', 0, '아니요', 'No'],
    // Not comparable, which is not the same as new.
    ['change', '', '—', '—'],
    ['bytes', null, '—', '—'], ['bytes', 'x', '—', '—'], ['label', 3, '—', '—'],
  ])('%s %j', (unit, value, korean, english) => {
    expect(figureText(unit, value, ko, 'ko')).toBe(korean);
    if (english) expect(figureText(unit, value, en, 'en').toLowerCase()).toBe(english.toLowerCase());
  });
});

const figures: Figures = {
  kind: 'traffic', period: '3h', cluster: null, namespace: 'shop', category: 'INTER_AZ', filters: { range: '3h', cluster: 'all', namespace: 'shop', category: 'INTER_AZ' }, notes: [{ key: 'chat.figures.overlap' }, { key: 'home.attention.hidden', params: { n: 3 } }],
  facts: [{ labelKey: 'chat.figures.f.total', unit: 'bytes', value: 2e9 },
    { labelKey: 'chat.figures.f.collected', unit: 'time', value: '2026-12-31T00:56:19.078Z' }],
  tables: [
    { titleKey: 'chat.figures.t.pairs', total: 9, columns: [
      { labelKey: 'network.col.source', unit: 'label' }, { labelKey: 'insights.reliability.colBytes', unit: 'bytes' }],
      rows: [['shop/a|b_c', 1e9], ['shop/c', 5e8]] },
    { titleKey: 'chat.figures.t.services', total: 0, rows: [], columns: [{ labelKey: 'network.col.source', unit: 'label' }] },
  ],
  href: '/network?range=3h', sources: ['dynamodb'],
};

describe('figureView', () => {
  it('says the period, the filters and what is not listed', () => {
    const view = figureView(figures, ko, 'ko');
    expect(view.caption).toBe('대시보드 수치, 최근 3시간, 네임스페이스 shop, AZ 간');
    expect(figureView({ ...figures, cluster: 'GPU01' }, ko, 'ko').caption).toBe('대시보드 수치, 최근 3시간, 클러스터 GPU01, 네임스페이스 shop, AZ 간');
    expect(view.notes).toEqual(['모니터의 범위가 겹칠 수 있으므로 값을 더하지 않습니다.', '필터 때문에 표시하지 않은 항목 3건']);
    expect(view.facts[0]).toEqual({ label: '전체 전송량', text: '2 GB' });
    expect(view.tables[0]).toEqual({ title: '전송량이 많은 통신', more: '외 7건',
      columns: [{ label: '로컬', numeric: false }, { label: '전송량', numeric: true }],
      rows: [['shop/a|b_c', '1 GB'], ['shop/c', '500 MB']] });
    expect(view.tables[1]).toMatchObject({ rows: [], more: null });
    expect(figureView({ ...figures, period: 'hourPair', namespace: null, category: null }, en, 'en').caption)
      .toBe('Dashboard figures, Last hour vs. the hour before');
    expect(figureView({ ...figures, period: 'latest', namespace: null, category: null }, ko, 'ko').caption).toBe('대시보드 수치, 마지막 수집 기준');
  });
});

it('says how many rows are left out, or only that there may be more', () => {
  const [first] = figures.tables;
  const more = (total: number | null, t = ko, lang: 'ko' | 'en' = 'ko') =>
    figureView({ ...figures, tables: [{ ...first, total }] }, t, lang).tables[0].more;
  expect([more(9), more(first.rows.length), more(null), more(null, en, 'en')])
    .toEqual(['외 7건', null, '상위 2건만 표시', 'Top 2 only']);
});

describe('figuresMarkdown', () => {
  it('is a table that a name with a bar does not break', () => {
    const text = figuresMarkdown(figureView(figures, ko, 'ko'), escapeMarkdown);
    expect(figuresMarkdown(figureView(figures, ko, 'ko'))).toContain('| shop/a\\|b_c | 1 GB |');
    expect(text).toBe([
      '대시보드 수치, 최근 3시간, 네임스페이스 shop, AZ 간', '- 전체 전송량: 2 GB\n- 마지막 수집: 2026. 12. 31. 00:56',
      '**전송량이 많은 통신**', '| 로컬 | 전송량 |\n| --- | ---: |\n| shop/a\\|b\\_c | 1 GB |\n| shop/c | 500 MB |', '외 7건',
      '**전송량이 많은 대상**', '해당 항목이 없습니다', '모니터의 범위가 겹칠 수 있으므로 값을 더하지 않습니다.',
      '필터 때문에 표시하지 않은 항목 3건',
    ].join('\n\n'));
  });

  it('can leave out the times, which the server does not know in the zone of the reader', () => {
    expect(figuresMarkdown(figureView(figures, ko, 'ko', { times: false }))).not.toContain('마지막 수집');
  });
});

it('names the days of a report', () => {
  const days = { ...figures, period: { from: '2026-12-21', to: '2026-12-27' }, category: null };
  expect(figureView(days, ko, 'ko').caption).toBe('대시보드 수치, 2026. 12. 21.부터 2026. 12. 27.까지, 네임스페이스 shop');
});
