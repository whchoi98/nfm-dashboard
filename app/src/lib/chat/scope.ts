// Which period and namespace a question means. Rules only: the result is one of the ranges of the
// filter bar and one of the known namespaces, so no text of the question gets into a query.
import type { TimeRange } from '../analytics/filters';
import type { DestCategory } from '../types';
import type { ChatView } from './types';

export interface Scope {
  range: TimeRange;
  /** The question names it itself; otherwise it is the one of the page. */
  rangeNamed: boolean;
  namespace: string;
  category: string;
}

/** A point in time or a calendar period, which the pages do not have: they always end now. */
const CALENDAR = new RegExp([
  '\\d{4}-\\d{1,2}-\\d{1,2}', '(?<![\\d.])\\d{4}([./])\\s*\\d{1,2}\\1\\s*\\d{1,2}(?!\\d)', '\\b\\d{1,2}/\\d{1,2}/\\d{2,4}\\b',
  '\\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t|tember)?|oct(ober)?|nov(ember)?|dec(ember)?)\\.?\\s+\\d{1,2}\\b',
  '\\d+\\s*월\\s*\\d+\\s*일', '\\d{1,2}:\\d{2}', '\\d+\\s*시(?![간도])', '오전|오후|새벽|자정|정오',
  '\\b\\d{1,2}\\s*[ap]\\.?m\\b', '그저께|그제|어제|지난\\s*주|지난\\s*달|저번|이번\\s*달|(?<![가-힣])한\\s*달(?!러)|작년|올해|지난해',
  '\\b(yesterday|last (week|month|year)|this (month|year))\\b',
].join('|'), 'i');

const HOUR = 60;
const DAY = 24 * HOUR;
/** Compared with the period before, "yesterday" and "last week" are lengths the pages have. */
const COMPARED: [RegExp, number][] = [
  [/(어제|전날|전일)\s*(보다|에 비해|대비|와 비교)|(than|to|with) yesterday/gi, DAY],
  [/지난\s*주\s*(보다|에 비해|대비|와 비교)|(than|to|with) last week/gi, 7 * DAY],
];
const WORDS: [RegExp, number][] = [
  [/오늘|하루|\btoday\b|\b(last|past) day\b/gi, DAY],
  [/(?<![가-힣])한\s*시간|\b(last|past|an) hour\b/gi, HOUR],
  [/일주일|(?<![가-힣])한\s*주(?![소요])|이번\s*주|\bthis week\b|\b(past|a) week\b/gi, 7 * DAY],
];
const UNITS: [RegExp, number][] = [
  [/(\d+)\s*(?:분(?![류석포])|minutes?\b|mins?\b)/gi, 1],
  [/(\d+)\s*(?:시간|hours?\b|hrs?\b)/gi, HOUR],
  [/(\d+)\s*(?:일(?![\w반부])|days?\b)/gi, DAY],
  [/(\d+)\s*(?:주(?![소요])|weeks?\b)/gi, 7 * DAY],
  [/(\d+)\s*(?:개월|달(?!러)|months?\b)/gi, 30 * DAY],
];
const RANGES: [TimeRange, number][] = [['15m', 15], ['1h', HOUR], ['3h', 3 * HOUR], ['24h', DAY], ['7d', 7 * DAY]];

/** The range that covers the period of the question; undefined when it names none, null when no range does. */
function rangeOf(question: string): TimeRange | null | undefined {
  let rest = question;
  const lengths = new Set<number>();
  const take = (rules: [RegExp, number][]) => {
    for (const [pattern, minutes] of rules) {
      rest = rest.replace(pattern, (_, n) => {
        lengths.add(minutes * (/^\d+$/.test(n ?? '') ? Number(n) : 1));
        return ' ';
      });
    }
  };
  take(COMPARED);
  if (CALENDAR.test(rest)) return null;
  take(WORDS);
  take(UNITS);
  if (lengths.size === 0) return undefined;
  if (lengths.size > 1) return null;
  const [minutes] = lengths;
  return RANGES.find(([, max]) => minutes <= max)?.[0] ?? null;
}

export const mentionsNamespace = (question: string) => /네임스페이스|namespace/i.test(question);

/** About all of them, or a question which of them it is. */
const ALL_NAMESPACES = new RegExp([
  '(모든|전체|어느|어떤|많은|적은|큰|작은|높은|낮은)\\s*네임스페이스', '네임스페이스\\s*(전체|별)',
  '\\b(all|every|across|by|per|which|each) namespaces?\\b',
].join('|'), 'i');

const CATEGORIES: [DestCategory, RegExp][] = [
  ['INTRA_AZ', /(같은|동일한?)\s*(AZ|가용\s*영역)|\b(same|intra)[- ]AZ\b/i],
  ['INTER_AZ', /(\bAZ|가용\s*영역)\s*(간(?!격)|사이)|\b(inter|cross)[- ]AZ\b|\bbetween AZs\b/i],
  ['INTER_VPC', /\bVPC\s*(간(?!격)|사이)|\b(inter|cross)[- ]VPC\b|\bbetween VPCs\b/i],
  ['INTER_REGION', /리전\s*(간(?!격)|사이)|\b(inter|cross)[- ]region\b|\bbetween regions\b/i],
  ['AMAZON_S3', /\bS3(?![\w-])/i],
  ['AMAZON_DYNAMODB', /\bDynamoDB\b/i],
];
const ALL_CATEGORIES = /범주|\bcategor(y|ies)\b/i;

function categoryOf(question: string, view: string): string {
  const named = CATEGORIES.filter(([, pattern]) => pattern.test(question));
  if (named.length === 1) return named[0][0];
  return named.length > 1 || ALL_CATEGORIES.test(question) ? 'all' : view;
}
export const mentionsCategories = (question: string) => ALL_CATEGORIES.test(question);

/** The known namespaces the question names. A plain word such as "default" counts only beside "namespace". */
function namespacesOf(question: string, known: string[]): string[] {
  return known.filter((name) => {
    const word = name.replace(/[^a-z0-9-]/gi, '\\$&');
    const whole = `(?<![a-z0-9-])${word}(?![a-z0-9-])`;
    const beside = `(네임스페이스|namespaces?)\\s+${whole}|${whole}\\s*(네임스페이스|namespaces?)`;
    return new RegExp(name.includes('-') ? whole : beside, 'i').test(question);
  });
}

/** null when the pages have no such period or namespace filter, so that no figures of another one are shown. */
export function readScope(question: string, view: ChatView, namespaces: string[]): Scope | null {
  const range = rangeOf(question);
  if (range === null) return null;
  const named = namespacesOf(question, namespaces);
  if (named.length > 1) return null;
  return {
    range: range ?? view.range,
    rangeNamed: range !== undefined,
    namespace: named[0] ?? (ALL_NAMESPACES.test(question) ? 'all' : view.namespace),
    category: categoryOf(question, view.category),
  };
}
