// The words of the report, shared by the page, the Markdown file and the CSV files.
import { MIN_EVENTS, MIN_JUDGED_BYTES, ratePerGb } from '../analytics/aggregate';
import { AZ_TRANSFER_USD_PER_GB, bytesToUsd } from '../analytics/cost';
import { DEFAULT_RETRANS_RATE, DEFAULT_TIMEOUT_RATE } from '../analytics/reliability';
import {
  calendarDay, formatBytes, formatDateTime, formatInteger, formatNumber, formatUsd, formatUsdExact,
} from '../format';
import type { Lang } from '../i18n/lang';
import { FAILURE_BUCKETS, FAILURE_BUCKETS_CRITICAL, MIN_CHANGED_BYTES, SURGE } from './actions';
import { ARCHIVE_START, type Period } from './period';
import type { Action, Compared, Counts, Daily, Ends, PeriodReport, Received } from './types';

export type Translate = (key: string, params?: Record<string, string | number>) => string;

/** A report with the language it is written in. */
export interface Words {
  report: PeriodReport;
  t: Translate;
  lang: Lang;
  /** Days of this period per day of the prior one: only months differ. */
  scale: number;
  /** Data is missing in one of the periods, so a change can come from that. */
  careful: boolean;
}

const ENOUGH_RECEIVED = 0.95;
/** Less than this is "about the same" in a sentence. */
const SAME = 0.03;
const DASH = '—';

export const receivedShare = (r: Received) => r.received / r.expected;

/** Too much data is missing in one of the periods to trust a comparison. */
export const isIncomplete = (coverage: PeriodReport['coverage']): boolean =>
  coverage !== null && [coverage.buckets.current, coverage.buckets.prior].some((r) => r !== null && receivedShare(r) < ENOUGH_RECEIVED);

/** The cluster was not collected in the period: its report would be one of zeros. */
export const hasNothing = ({ cluster, coverage }: Pick<PeriodReport, 'cluster' | 'coverage'>): boolean =>
  cluster !== null && coverage?.buckets.current.received === 0;

/** Days of the period per day of the prior one: only months differ. */
export const scaleOf = ({ days, prior }: Period) => (prior ? days / prior.days : 1);

export function words(report: PeriodReport, t: Translate, lang: Lang): Words {
  return {
    report, t, lang,
    scale: scaleOf(report.period),
    careful: isIncomplete(report.coverage),
  };
}

/** `nfm-report-week-2026-12-21`; the end of chosen dates, the cluster, the namespace and the name of a table follow. */
export const fileName = ({ period, cluster, namespace }: Pick<PeriodReport, 'period' | 'cluster' | 'namespace'>, table?: string) =>
  ['nfm-report', period.type, period.from, period.type === 'custom' && period.to, cluster, namespace, table].filter(Boolean).join('-');

export function endName(code: string, t: Translate, addresses = 0): string {
  const [kind, name] = [code.slice(0, 2), code.slice(2)];
  if (kind === 'w:') return name.replace(/^\//, '');
  if (kind !== 'x:') return name;
  if (name === 'INTER_REGION') return t('report.end.region');
  if (name !== 'UNCLASSIFIED') return t(`category.${name}`);
  return addresses > 0 ? t('report.end.unclassifiedCount', { n: addresses }) : t('report.end.unclassified');
}

export function pairName({ a, b, addresses }: Ends, t: Translate): string {
  const [from, to] = [endName(a, t, addresses), endName(b, t, addresses)];
  return a === b ? from : `${from} ↔ ${to}`;
}

export const percent = (share: number) => `${formatNumber(share * 100)}%`;

/** The change as a share of the prior value; null when one of them is not there, 'new' for something out of nothing. */
export function changeOf({ current, prior }: Compared<number | null>, scale = 1): number | 'new' | null {
  if (current === null || prior === null) return null;
  if (prior === 0) return current === 0 ? 0 : 'new';
  return current / (prior * scale) - 1;
}

/** The change for a column. The sums of a month are compared by their daily mean, `rate` values as they are. */
export function changeText(value: Compared<number | null>, { t, lang, scale }: Words, { rate = false } = {}): string {
  const change = changeOf(value, rate ? 1 : scale);
  if (change === null) return DASH;
  if (change === 'new') return t('report.change.new');
  if (change >= 10) return t('report.change.times', { n: formatInteger(change + 1, lang) });
  const text = percent(change);
  return change > 0 && text !== '0.0%' ? `+${text}` : text;
}

/** Estimated dollars of both periods over all billed categories. */
export function costOf(daily: Daily): Compared<number> {
  const sum = (which: 'current' | 'prior') =>
    daily.categories.reduce((usd, c) => usd + bytesToUsd(c[which]?.bytes ?? 0, c.category), 0);
  return { current: sum('current'), prior: daily.totals.prior && sum('prior') };
}

/** Events per GB; null without traffic, where any number of events can still have happened. */
export function ratesOf({ current, prior }: Compared<Counts>): Record<'retransmissions' | 'timeouts', Compared<number | null>> {
  const rate = (c: Counts | null, event: 'retransmissions' | 'timeouts') => (c && c.bytes > 0 ? ratePerGb(c[event], c.bytes) : null);
  const both = (event: 'retransmissions' | 'timeouts') => ({ current: rate(current, event), prior: rate(prior, event) });
  return { retransmissions: both('retransmissions'), timeouts: both('timeouts') };
}

/** "직전 주보다 7.7% 늘었습니다." The end of a sentence that began with the value. */
function compareText(value: Compared<number>, { t, report: { period }, scale }: Words, rate: boolean): string | null {
  const change = changeOf(value, rate ? 1 : scale);
  if (change === null) return null;
  const prior = t(`report.prior.${period.type}`);
  if (change === 'new') return t('report.compare.new', { prior });
  if (Math.abs(change) < SAME - 1e-9) return t(`report.compare.same.${period.type}`);
  const key = `report.compare.${change > 0 ? 'up' : 'down'}${period.type === 'month' && !rate ? 'Daily' : ''}`;
  return t(key, { prior, percent: percent(Math.abs(change)) });
}

function valueSentence(
  metric: 'traffic' | 'retransmissions' | 'timeouts' | 'cost', value: Compared<number>, text: string, w: Words,
): string {
  if (metric !== 'traffic' && value.current === 0) return w.t(`report.sum.${metric}.zero`);
  const compare = compareText(value, w, metric === 'retransmissions' || metric === 'timeouts');
  return compare === null ? w.t(`report.sum.${metric}.alone`, { value: text }) : w.t(`report.sum.${metric}`, { value: text, compare });
}

function eventSentence(event: 'retransmissions' | 'timeouts', totals: Compared<Counts>, w: Words): string {
  const n = totals.current[event];
  const { current, prior } = ratesOf(totals)[event];
  return n > 0 && current === null
    ? w.t(`report.sum.${event}.count`, { n: formatInteger(n, w.lang) }) : valueSentence(event, { current: current ?? 0, prior }, formatNumber(current), w);
}

const isEmpty = (c: Counts) => c.bytes === 0 && c.retransmissions === 0 && c.timeouts === 0;

/** Three to five sentences made by rules, so that the same period always reads the same. */
export function summaryLines(w: Words): string[] {
  const { t, report: { daily, actions } } = w;
  if (daily && isEmpty(daily.totals.current)) return [t('report.sum.nothing')];
  const missing = (...sections: string[]) => `${sections.map((s) => t(`report.section.${s}`)).join(', ')}: ${t('report.notRead')}`;
  const lines: string[] = [];
  if (daily) {
    const { totals } = daily;
    const cost = costOf(daily);
    lines.push(
      valueSentence('traffic', { current: totals.current.bytes, prior: totals.prior && totals.prior.bytes }, formatBytes(totals.current.bytes), w),
      eventSentence('retransmissions', totals, w),
      eventSentence('timeouts', totals, w),
      valueSentence('cost', cost, formatUsd(cost.current, t), w),
    );
  } else {
    lines.push(missing('traffic', 'reliability', 'cost'));
  }
  if (!actions) return [...lines, missing('actions')];
  const [first] = actions.problems;
  return [...lines, first
    ? t('report.sum.problems', { n: actions.problemCount, target: pairName(first, t), fact: actionFacts(first, w)[0] })
    : t('report.sum.noProblems')];
}

/** What was found about an action item, one sentence per rule. */
export function actionFacts(action: Action, { t, lang, report: { period } }: Words): string[] {
  const { current, prior, usd } = action;
  const monthly = period.type === 'month';
  // A month is compared by its daily mean, so the sentence has to show daily means too.
  const perDay = (now: number, before: number, text: (n: number) => string) => ({
    current: text(monthly ? now / period.days : now),
    prior: text(monthly && period.prior ? before / period.prior.days : before),
  });
  const over = (kind: 'retransmissions' | 'timeouts', rate: number | null, bar: number) =>
    t(`report.action.${kind}`, { value: formatNumber(rate), bar });
  return action.kinds.map((kind) => {
    switch (kind) {
      // With traffic some of the connections worked.
      case 'failure': return t(`report.action.${action.timeoutRate === null ? 'failure' : 'failing'}`, { n: formatInteger(current.timeouts, lang) });
      case 'retransmissions': return over(kind, action.retransRate, DEFAULT_RETRANS_RATE);
      case 'timeouts': return over(kind, action.timeoutRate, DEFAULT_TIMEOUT_RATE);
      case 'surge': case 'drop': {
        if (!prior || isEmpty(prior)) return t('report.action.appeared', { current: formatBytes(current.bytes) });
        if (isEmpty(current)) return t('report.action.gone', { prior: formatBytes(prior.bytes) });
        return t(`report.action.${kind}${monthly ? 'Daily' : ''}`, perDay(current.bytes, prior.bytes, formatBytes));
      }
      case 'cost': return t(`report.action.cost${monthly ? 'Daily' : ''}`, perDay(usd.current, usd.prior ?? 0, formatUsdExact));
    }
  });
}

/** Whether it goes on, and whether the prior period had it too. */
export function actionState(action: Action, { t }: Words): string {
  if (action.badDays === 0) return '';
  if (action.sinceBefore === null) return action.ended ? t('report.action.ended') : '';
  if (action.ended) return t(action.sinceBefore ? 'report.action.endedSinceBefore' : 'report.action.endedBegan');
  return t(action.sinceBefore ? 'report.action.sinceBefore' : 'report.action.began');
}

export const actionDays = (action: Action, { t, report: { period } }: Words) =>
  (action.badDays > 0 ? t('report.action.days', { n: action.badDays, total: period.days }) : '');

export const koreanTime = (at: number | null, lang: Lang) => (at === null ? '' : formatDateTime(at, lang, { korea: true }));

export const daySpan = ({ from, to }: { from: string; to: string }, { t, lang }: Pick<Words, 't' | 'lang'>) =>
  t('common.range', { from: calendarDay(from, lang, { year: true }), to: calendarDay(to, lang, { year: true }) });

export function askText(action: Action, w: Words): string {
  const { t, lang, report: { period } } = w;
  return t('report.action.question', {
    from: calendarDay(period.from, lang, { year: true }), to: calendarDay(period.to, lang, { year: true }),
    target: pairName(action, t), fact: actionFacts(action, w).join(' '),
  });
}

/** The lines under the title: what the document covers and how much of the data there is. */
export function headerFacts(w: Words): { label: string; value: string }[] {
  const { t, lang, report: { period, cluster, namespace, madeAt, coverage, priorUncollected } } = w;
  const scope = [cluster && t('report.scopeCluster', { name: cluster }), namespace && t('report.scopeNamespace', { name: namespace })].filter(Boolean);
  const share = coverage?.buckets.current;
  return [
    { label: t('report.period'), value: daySpan(period, w) },
    { label: t('report.compared'), value: period.prior
      ? daySpan(period.prior, w) : priorUncollected ? t('report.comparedUncollected')
      : t('report.comparedNone', { day: calendarDay(ARCHIVE_START, lang, { year: true }) }) },
    { label: t('report.scope'), value: scope.join(', ') || t('report.scopeAll') },
    { label: t('report.madeAt'), value: t('report.koreaTime', { time: koreanTime(madeAt, lang) }) },
    { label: t('report.received'), value: share
      ? t('report.receivedValue', { percent: percent(receivedShare(share)), expected: share.expected, received: share.received })
      : t('report.notRead') },
  ];
}

export function carefulNote({ t, careful, report: { coverage } }: Words): string | null {
  if (!careful || !coverage) return null;
  const { current, prior } = coverage.buckets;
  return prior
    ? t('report.carefulNote', { current: percent(receivedShare(current)), prior: percent(receivedShare(prior)) })
    : t('report.carefulNoteAlone', { current: percent(receivedShare(current)) });
}

/** What was not compared, because a cluster was collected in a part of the time only. */
export function lacking({ cluster, coverage, period }: Pick<PeriodReport, 'cluster' | 'coverage' | 'period'>): { key: string; params?: { names: string } } | null {
  if (!coverage?.lacking?.length) return null;
  // Of one cluster without a prior period carefulNote says it already.
  if (cluster !== null) return period.prior && { key: 'report.lackingOne' };
  return { key: period.prior ? 'report.lacking' : 'report.lackingAlone', params: { names: coverage.lacking.join(', ') } };
}
export function lackingNote({ t, report }: Words): string | null {
  const note = lacking(report);
  return note && t(note.key, note.params);
}

/** Why 6.8 TB after 7.1 TB is no change: the months have not the same number of days. */
export const monthlyNote = ({ t, report: { period } }: Words) =>
  (period.type === 'month' && period.prior ? t('report.note.daily') : null);

/** At the pace of the period, in dollars per 30 days. */
export const monthlyCost = (daily: Daily, period: Period) => (costOf(daily).current / period.days) * 30;

/** The appendix without its tables: thresholds, terms, cost basis and what the data covers. */
export function appendix({ t, report: { pairs, actions } }: Words): { title: string; lines: string[] }[] {
  const ends = [...(pairs ? [...pairs.traffic, ...pairs.retransmissions, ...pairs.timeouts, ...pairs.cost] : []),
    ...(actions ? [...actions.problems, ...actions.changes] : [])].flatMap(({ a, b }) => [a, b]);
  const clusters = ends.some((end) => end.startsWith('w:') && end.includes('@')) ? ['clusters'] : [];
  return [
    { title: t('report.appendix.rules'), lines: [
      t('report.appendix.rule.rates', {
        retrans: DEFAULT_RETRANS_RATE, timeout: DEFAULT_TIMEOUT_RATE, bytes: formatBytes(MIN_JUDGED_BYTES), events: MIN_EVENTS,
      }),
      t('report.appendix.rule.failure', { warn: FAILURE_BUCKETS, critical: FAILURE_BUCKETS_CRITICAL }),
      t('report.appendix.rule.ended'),
      t('report.appendix.rule.change', { surge: SURGE, bytes: formatBytes(MIN_CHANGED_BYTES) }),
    ] },
    { title: t('report.appendix.terms'), lines: ['retransmission', 'timeout', 'rtt', 'nhi'].map((term) => t(`report.appendix.term.${term}`)) },
    { title: t('report.appendix.cost'), lines: [
      t('report.appendix.cost.rate', { rate: AZ_TRANSFER_USD_PER_GB }), t('report.appendix.cost.estimate'),
    ] },
    { title: t('report.appendix.scope'), lines: ['monitors', 'once', ...clusters, 'days'].map((line) => t(`report.appendix.scope.${line}`)) },
  ];
}
