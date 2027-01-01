// Which period, namespace and cluster a question means. Rules only: the result is one of the ranges of the
// filter bar and one of the known names, so no text of the question gets into a query.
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
  cluster: string;
  clusterNamed: boolean;
}

/** A point in time or a period that the pages do not have: theirs always end now. */
const NOT_SERVED = new RegExp([
  '\\d{4}-\\d{1,2}-\\d{1,2}', '(?<![\\d.])\\d{4}([./])\\s*\\d{1,2}\\1\\s*\\d{1,2}(?!\\d)', '\\b\\d{1,2}/\\d{1,2}/\\d{2,4}\\b',
  '\\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t|tember)?|oct(ober)?|nov(ember)?|dec(ember)?)\\.?\\s+\\d{1,2}\\b',
  '(?<!\\d)\\d{1,2}\\s*월', '(?<!\\d)(?<!(최근|지난)\\s*)\\d{1,2}\\s*일(에|날|부터|까지)', '\\d{1,2}:\\d{2}', '\\d+\\s*시(?![간도])', '오전|오후|새벽|자정|정오',
  '\\b\\d{1,2}\\s*[ap]\\.?m\\b', '그저께|그제|어제|지난\\s*주|지난\\s*달|저번|이번\\s*달|(?<![가-힣])한\\s*달(?!러)|작년|올해|지난해|금월|당월|월간|[상하]반기|반년|여러\\s*날|(?<![가-힣])수\\s*(시간|일)|\\d\\s*년|일\\s*년',
  '\\b(yesterday|last week|(last|past|this) (month|year)|\\d+ years?)\\b',
  '\\b(in|of|since|during|for) (march|may)\\b',
  '\\b(january|february|april|june|july|august|september|october|november|december|q[1-4])\\b',
  '(?<![가-힣])(전날|전일|전주)', '\\b(previous|prior|preceding) (hour|day|week|month|year)\\b', '\\b(hour|day|week|month|year) before\\b',
  // Parts of a day, of a week and of a year.
  '어젯밤|지난\\s*밤|간밤|밤사이|밤새|(?<![가-힣])밤에|(?<![가-힣])낮에|아침|점심|저녁|반나절', '주말|평일|[월화수목금토일]요일', '분기|전월|전년|연말|연초|월초|월말|주초',
  '\\b(last night|tonight|overnight|morning|afternoon|evening|noon|midnight|weekends?|weekdays?|quarter)\\b',
  '\\b(mon|tues|wednes|thurs|fri|satur|sun)days?\\b',
  // From an event on, or a number that is not told.
  '이후|며칠|(?<![가-힣])몇\\s*(분|시간|일|주|달|개월)', '(?<![가-힣])(한두|두세|서너|두어|너댓)\\s*(분|시간|일|주|달)', '\\bsince\\b', '\\b(few|couple of|several) (minutes|hours|days|weeks|months)\\b',
].join('|'), 'i');

const HOUR = 60;
const DAY = 24 * HOUR;
/** Compared with the period before, "yesterday" and "last week" are lengths the pages have. */
const compared = (korean: string, english: string) => new RegExp(
  `(?<![가-힣])(${korean})\\s*(보다|에 비해|대비|(와|과|랑|이랑|하고) 비교)`
  + `|\\b(than|(?<!up )to|with|against|vs\\.?|versus|(different|changed?|up|down) from) (the )?(${english})\\b`, 'gi');
const COMPARED: [RegExp, number][] = [
  [compared('(직전|전) 시간', '(previous|prior|preceding) hour|hour before'), HOUR],
  [compared('어제|전날|전일', 'yesterday|(previous|prior|preceding) day|day before(?! yesterday)'), DAY],
  [compared('지난\\s*주|전주', '(last|previous|prior|preceding) week|week before(?! last)'), 7 * DAY],
];
const WORDS: [RegExp, number][] = [
  [/오늘|금일|하루|\btoday\b|\b(last|past) day\b/gi, DAY],
  [/(?<![가-힣])이틀/g, 2 * DAY], [/(?<![가-힣])사흘/g, 3 * DAY], [/(?<![가-힣])나흘/g, 4 * DAY],
  [/(?<![가-힣])닷새/g, 5 * DAY], [/(?<![가-힣])열흘/g, 10 * DAY], [/(?<![가-힣])보름/g, 15 * DAY],
  [/\bhalf an hour\b/gi, HOUR / 2], [/\b(last|past|an) hour\b/gi, HOUR],
  [/일주일|이번\s*주|금주|주간|\bthis week\b|\b(past|a) week\b/gi, 7 * DAY],
];
const NUMBERS: Record<string, number> = {
  한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열두: 12, 열: 10, 스물네: 24,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12,
};
/** A number in letters before a unit of time. "분" is left out: after such a number it means people. */
const SPELLED = new RegExp(`(?<![a-z가-힣])(${Object.keys(NUMBERS).join('|')})\\s*(?=(시간|주|달)|(minute|hour|day|week|month)s?\\b)`, 'gi');
const UNITS: [RegExp, number][] = [
  [/(\d+(?:\.\d+)?)\s*(?:분(?![류석포])|minutes?\b|mins?\b)/gi, 1],
  [/(\d+(?:\.\d+)?)\s*(?:시간|hours?\b|hrs?\b)/gi, HOUR],
  [/(\d+)\s*(?:일(?![\w반부])|days?\b)/gi, DAY],
  [/(\d+)\s*(?:주(?![소요])|weeks?\b)/gi, 7 * DAY],
  [/(\d+)\s*(?:개월|달(?!러)|months?\b)/gi, 30 * DAY],
  // "24h", but not a part of the name of a pod, and not the "500m" of a CPU.
  [/(?<![\w.-])(5|10|15|20|30|45|60|90|120|180)m(?![\w.-]*\w)/gi, 1], [/(?<![\w.-])(\d+)h(?![\w.-]*\w)/gi, HOUR],
  [/(?<![\w.-])(\d+)d(?![\w.-]*\w)/gi, DAY], [/(?<![\w.-])(\d+)w(?![\w.-]*\w)/gi, 7 * DAY],
];
const RANGES: [TimeRange, number][] = [['15m', 15], ['1h', HOUR], ['3h', 3 * HOUR], ['24h', DAY], ['7d', 7 * DAY]];

/** How far apart the points of a series are, which is no period. */
const STEPS = new RegExp('\\d+\\s*(분|시간|일|주)\\s*(단위|간격|마다|버킷|주기)'
  + '|\\bevery \\d+ (minute|hour|day|week)s?\\b|\\b\\d+ (minute|hour|day|week)s? (bucket|interval|step|granularity|resolution)s?\\b', 'gi');
const HALF = /(\d+)\s*시간\s*반(?![가-힣])|\b(an|\d+)? ?(?:hours? and a half\b|and a half hours?\b)/gi;

/** A name such as "batch/morning-report" is no time, "1h/24h" is two, and "inter-AZ" is a category. */
const NAMES = /(?=[\w.:/-]*[a-z])[\w.:]+(?:[-/][\w.:]+)+/gi;
const NO_NAME = /^(\d+[mhdw](\/\d+[mhdw])+|(inter|intra|cross|same|to|az|vpc|region|s3|dynamodb)([-/](az|vpc|region|to|s3|dynamodb))+)$/i;
const withoutNames = (question: string) => question.replace(NAMES, (name) =>
  (NO_NAME.test(name) ? name : /^\d+-(minute|hour|day|week)s?$/i.test(name) ? name.replace('-', ' ') : ' '));

/** The range that covers the period of the question; undefined when it names none, null when no range does. */
function rangeOf(question: string): { range: TimeRange; wider: boolean } | null | undefined {
  let rest = withoutNames(question).replace(SPELLED, (_, word: string) => `${NUMBERS[word.toLowerCase()]} `)
    .replace(HALF, (_, korean?: string, english?: string) => `${Number(korean ?? english) || 1}.5 시간 `).replace(STEPS, ' ');
  const lengths = new Set<number>();
  const take = (rules: [RegExp, number][]) => {
    for (const [pattern, minutes] of rules) {
      // Without a group of its own the pattern passes the position here, which is a number.
      rest = rest.replace(pattern, (_, n?: string | number) => {
        lengths.add(minutes * (typeof n === 'string' && /^\d+(\.\d+)?$/.test(n) ? Number(n) : 1));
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

/** A word before "namespace" that says something about it and is not its name. */
const NO_NAMESPACE_NAME = /^(kubernetes|k8s|eks|aws|pod|top|same|which|what|each|every|any|all|one|single|other|another|this|that|whole|entire|az|vpc|dns|tcp|rtt|[^a-z]*)$/i;
const NAMESPACE_NAMES = new RegExp('(?<![a-z0-9-])([a-z0-9][a-z0-9-]*)\\s*네임스페이스|네임스페이스\\s+([a-z0-9]+(?:-[a-z0-9]+)+)'
  + '|\\b(?:in|of|for|from|to) (?:the )?([a-z0-9][a-z0-9-]*) namespace\\b|\\bnamespace ([a-z0-9]+(?:-[a-z0-9]+)+)', 'gi');
/** "payments 네임스페이스" where no such namespace is known: the values of another one are no answer. */
export function namesUnknownNamespace(question: string, known: string[]): boolean {
  const names = [...question.matchAll(NAMESPACE_NAMES)].map((m) => (m[1] ?? m[2] ?? m[3] ?? m[4]).toLowerCase());
  return names.some((name) => !NO_NAMESPACE_NAME.test(name) && !known.some((k) => k.toLowerCase() === name));
}

const CATEGORIES: [DestCategory, RegExp][] = [
  ['INTRA_AZ', /(같은|동일한?)\s*(AZ|가용\s*영역)|\b(same|intra)[- ]AZ\b/i],
  ['INTER_AZ', /(\bAZ|가용\s*영역)\s*(간(?!격)|사이)|\b(inter|cross)[- ]AZ\b|\bbetween AZs\b/i],
  ['INTER_VPC', /\bVPC\s*(간(?!격)|사이)|\b(inter|cross)[- ]VPC\b|\bbetween VPCs\b/i],
  ['INTER_REGION', /리전\s*(간(?!격)|사이)|\b(inter|cross)[- ]region\b|\bbetween regions\b/i],
  ['AMAZON_S3', /\bS3(?!\w)/i],
  ['AMAZON_DYNAMODB', /\bDynamoDB\b/i],
];
const ALL_CATEGORIES = /범주|\bcategor(y|ies)\b/i;

function categoryOf(question: string, view: string): string {
  const text = withoutNames(question); // "carts-dynamodb" is a workload
  const named = CATEGORIES.filter(([, pattern]) => pattern.test(text));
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

/** About all of them, or a question which of them it is. "클러스터 전체" is the whole of one. */
const ALL_CLUSTERS = new RegExp([
  '(모든|전체|여러|다른|어느|어떤|많은|적은|큰|작은|높은|낮은)\\s*(EKS\\s*)?클러스터', '클러스터\\s*(별|간|끼리|비교)',
  '\\b(all|every|across|by|per|which|each|between) (the )?(eks )?clusters?\\b',
].join('|'), 'i');

/** A word before "cluster" that says something about it and is not its name. */
const NO_CLUSTER_NAME = /^(kubernetes|k8s|eks|aws|gpu|same|which|what|each|every|any|all|one|single|other|another|this|that|whole|entire|redis|kafka|msk|aurora|rds|elasticache|opensearch|[^a-z]*)$/i;
const CLUSTER_NAMES = new RegExp('(?<![a-z0-9@_-])([a-z0-9][a-z0-9_-]*)\\s*클러스터|클러스터\\s+([a-z0-9]+(?:[_-][a-z0-9]+)+)'
  + '|\\b(?:in|of|for|from|to|on) (?:the )?([a-z0-9][a-z0-9_-]*) cluster\\b|(?<![a-z0-9/_-])cluster ([a-z0-9]+(?:[_-][a-z0-9]+)+)', 'gi');
/** "payments 클러스터" where no such cluster is collected: the values of another one are no answer. */
export function namesUnknownCluster(question: string, known: string[]): boolean {
  const names = [...question.matchAll(CLUSTER_NAMES)].map((m) => (m[1] ?? m[2] ?? m[3] ?? m[4]).toLowerCase());
  return names.some((name) => !NO_CLUSTER_NAME.test(name) && !known.some((k) => k.toLowerCase() === name));
}

/** The known clusters that the question names, and the question without them. */
function clustersOf(question: string, known: string[], namespaces: string[]): { named: string[]; rest: string } {
  const named: string[] = [];
  let rest = question;
  for (const name of known) {
    const word = name.replace(/[^a-z0-9-]/gi, '\\$&');
    const whole = `(?<![a-z0-9._-])${word}(?![a-z0-9_-])`;
    const marked = `@${word}(?![a-z0-9_-])|(클러스터|\\bclusters?)\\s+${whole}|${whole}\\s*(클러스터|clusters?)`;
    // A word that is also a namespace is the cluster only where the question says so.
    const isNamespace = namespaces.some((n) => n.toLowerCase() === name.toLowerCase());
    const without = rest.replace(new RegExp(isNamespace ? marked : `${marked}|${whole}`, 'gi'), ' ');
    if (without === rest) continue;
    named.push(name);
    rest = without;
  }
  return { named, rest };
}

/**
 * null when the pages have no such period, namespace or cluster filter, so that no figures of another one
 * are shown. `clusters`: none when there is nothing to choose from.
 */
export function readScope(asked: string, view: ChatView, namespaces: string[], clusters: string[] = []): Scope | null {
  const { named: inClusters, rest: question } = clustersOf(asked, clusters, namespaces);
  const period = rangeOf(question);
  const named = namespacesOf(question, namespaces);
  if (period === null || named === null || named.length > 1 || inClusters.length > 1) return null;
  return {
    range: period?.range ?? view.range,
    rangeNamed: period !== undefined,
    wider: period?.wider ?? false,
    namespace: named[0] ?? (ALL_NAMESPACES.test(question) ? 'all' : view.namespace),
    namespaceNamed: named.length > 0,
    category: categoryOf(question, view.category),
    cluster: inClusters[0] ?? (clusters.length && ALL_CLUSTERS.test(question) ? 'all' : view.cluster),
    clusterNamed: inClusters.length > 0,
  };
}
