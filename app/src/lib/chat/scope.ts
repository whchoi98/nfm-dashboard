// Which period and namespace a question means. Rules only: the result is one of the ranges of the
// filter bar and one of the known namespaces, so no text of the question gets into a query.
import type { TimeRange } from '../analytics/filters';
import type { DestCategory } from '../types';
import type { ChatView } from './types';

/** A longer text is a pasted log or document: its names and times are not those of a question. */
export const MAX_QUESTION = 2000;

export interface Scope {
  range: TimeRange;
  /** The question names it itself; otherwise it is the one of the page. */
  rangeNamed: boolean;
  /** The pages have no range of the length that the question names, so this is the next longer one. */
  wider: boolean;
  namespace: string;
  namespaceNamed: boolean;
  category: string;
}

/** A point in time or a period that the pages do not have: theirs always end now. */
const NOT_SERVED = new RegExp([
  '\\d{4}-\\d{1,2}-\\d{1,2}', '(?<![\\d.])\\d{4}([./])\\s*\\d{1,2}\\1\\s*\\d{1,2}(?!\\d)', '\\b\\d{1,2}/\\d{1,2}/\\d{2,4}\\b',
  '\\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t|tember)?|oct(ober)?|nov(ember)?|dec(ember)?)\\.?\\s+\\d{1,2}\\b',
  '\\d+\\s*월\\s*\\d+\\s*일', '(?<!\\d)(?<!(최근|지난)\\s*)\\d{1,2}\\s*일(에|날)', '\\d{1,2}:\\d{2}', '\\d+\\s*시(?![간도])', '오전|오후|새벽|자정|정오',
  '\\b\\d{1,2}\\s*[ap]\\.?m\\b', '그저께|그제|어제|지난\\s*주|지난\\s*달|저번|이번\\s*달|(?<![가-힣])한\\s*달(?!러)|작년|올해|지난해',
  '\\b(yesterday|last (week|month|year)|this (month|year))\\b',
  // Parts of a day, of a week and of a year.
  '어젯밤|간밤|밤사이|밤새|(?<![가-힣])밤에|(?<![가-힣])낮에|아침|점심|저녁|반나절', '주말|평일|[월화수목금토일]요일', '분기|전월|전년|연말|연초|월초|월말|주초',
  '\\b(last night|tonight|overnight|morning|afternoon|evening|noon|midnight|weekends?|weekdays?|quarter)\\b',
  '\\b(mon|tues|wednes|thurs|fri|satur|sun)days?\\b',
  // From an event on, or a number that is not told.
  '이후|며칠|(?<![가-힣])몇\\s*(분|시간|일|주|달|개월)', '\\bsince\\b', '\\b(few|couple of|several) (minutes|hours|days|weeks|months)\\b',
].join('|'), 'i');

const HOUR = 60;
const DAY = 24 * HOUR;
/** Compared with the period before, "yesterday" and "last week" are lengths the pages have. */
const COMPARED: [RegExp, number][] = [
  [/(어제|전날|전일)\s*(보다|에 비해|대비|와 비교)|(than|to|with) yesterday/gi, DAY],
  [/(지난\s*주|전주)\s*(보다|에 비해|대비|와 비교)|(than|to|with) last week/gi, 7 * DAY],
];
const WORDS: [RegExp, number][] = [
  [/오늘|하루|\btoday\b|\b(last|past) day\b/gi, DAY],
  [/(?<![가-힣])이틀/g, 2 * DAY], [/(?<![가-힣])사흘/g, 3 * DAY], [/(?<![가-힣])나흘/g, 4 * DAY],
  [/(?<![가-힣])닷새/g, 5 * DAY], [/(?<![가-힣])열흘/g, 10 * DAY], [/(?<![가-힣])보름/g, 15 * DAY],
  [/\bhalf an hour\b/gi, HOUR / 2], [/\b(last|past|an) hour\b/gi, HOUR],
  [/일주일|이번\s*주|\bthis week\b|\b(past|a) week\b/gi, 7 * DAY],
];
const NUMBERS: Record<string, number> = {
  한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열두: 12, 열: 10,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12,
};
/** A number in letters before a unit of time. "분" is left out: after such a number it means people. */
const SPELLED = new RegExp(`(?<![a-z가-힣])(${Object.keys(NUMBERS).join('|')})\\s*(?=(시간|주|달)|(minute|hour|day|week|month)s?\\b)`, 'gi');
const UNITS: [RegExp, number][] = [
  [/(\d+)\s*(?:분(?![류석포])|minutes?\b|mins?\b)/gi, 1],
  [/(\d+)\s*(?:시간|hours?\b|hrs?\b)/gi, HOUR],
  [/(\d+)\s*(?:일(?![\w반부])|days?\b)/gi, DAY],
  [/(\d+)\s*(?:주(?![소요])|weeks?\b)/gi, 7 * DAY],
  [/(\d+)\s*(?:개월|달(?!러)|months?\b)/gi, 30 * DAY],
  // "24h", but not a part of the name of a pod.
  [/(?<![\w.-])(\d+)m(?![\w.-]*\w)/gi, 1], [/(?<![\w.-])(\d+)h(?![\w.-]*\w)/gi, HOUR],
  [/(?<![\w.-])(\d+)d(?![\w.-]*\w)/gi, DAY], [/(?<![\w.-])(\d+)w(?![\w.-]*\w)/gi, 7 * DAY],
];
const RANGES: [TimeRange, number][] = [['15m', 15], ['1h', HOUR], ['3h', 3 * HOUR], ['24h', DAY], ['7d', 7 * DAY]];

/** A name such as "batch/morning-report" is no time, "1h/24h" is two. */
const NAMES = /(?=[\w.:/-]*[a-z])[\w.:]+(?:[-/][\w.:]+)+/gi;
const withoutNames = (question: string) =>
  question.replace(NAMES, (name) => (/^\d+[mhdw](\/\d+[mhdw])+$/i.test(name) ? name : ' '));

/** The range that covers the period of the question; undefined when it names none, null when no range does. */
function rangeOf(question: string): { range: TimeRange; wider: boolean } | null | undefined {
  let rest = withoutNames(question).replace(SPELLED, (_, word: string) => `${NUMBERS[word.toLowerCase()]} `);
  const lengths = new Set<number>();
  const take = (rules: [RegExp, number][]) => {
    for (const [pattern, minutes] of rules) {
      // Without a group of its own the pattern passes the position here, which is a number.
      rest = rest.replace(pattern, (_, n?: string | number) => {
        lengths.add(minutes * (typeof n === 'string' && /^\d+$/.test(n) ? Number(n) : 1));
        return ' ';
      });
    }
  };
  take(COMPARED);
  if (NOT_SERVED.test(rest)) return null;
  take(WORDS);
  take(UNITS);
  if (lengths.size === 0) return undefined;
  if (lengths.size > 1) return null;
  const [minutes] = lengths;
  const found = RANGES.find(([, max]) => minutes <= max);
  return found ? { range: found[0], wider: minutes < found[1] } : null;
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

/**
 * The known namespaces the question names; null when a plain word such as "monitoring" is one of them
 * and stands alone, so that nobody knows whether the namespace is meant.
 */
function namespacesOf(question: string, known: string[]): string[] | null {
  const named: string[] = [];
  for (const name of known) {
    const word = name.replace(/[^a-z0-9-]/gi, '\\$&');
    const whole = `(?<![a-z0-9-])${word}(?![a-z0-9-])`;
    if (!new RegExp(whole, 'i').test(question)) continue;
    const clear = `(네임스페이스|namespaces?)\\s+${whole}|${whole}(/|\\s*(네임스페이스|namespaces?))`;
    if (!name.includes('-') && !new RegExp(clear, 'i').test(question)) return null;
    named.push(name);
  }
  return named;
}

/** null when the pages have no such period or namespace filter, so that no figures of another one are shown. */
export function readScope(question: string, view: ChatView, namespaces: string[]): Scope | null {
  const period = rangeOf(question);
  const named = namespacesOf(question, namespaces);
  if (period === null || named === null || named.length > 1) return null;
  return {
    range: period?.range ?? view.range,
    rangeNamed: period !== undefined,
    wider: period?.wider ?? false,
    namespace: named[0] ?? (ALL_NAMESPACES.test(question) ? 'all' : view.namespace),
    namespaceNamed: named.length > 0,
    category: categoryOf(question, view.category),
  };
}
