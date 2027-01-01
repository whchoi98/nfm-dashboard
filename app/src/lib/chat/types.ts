// What the chat page and /api/ai tell each other about one question. No I/O and no server
// module, so both sides import it. Values are data: names, keys, units and raw numbers.
import type { AttentionSignal } from '../analytics/attention';
import { DEFAULT_SIGMA, type Measured } from '../analytics/anomalies';
import { parseFilters, type TimeRange } from '../analytics/filters';
import { DEFAULT_RETRANS_RATE, DEFAULT_TIMEOUT_RATE } from '../analytics/reliability';
import type { ReportQuery } from '../report/period';
import type { Ends } from '../report/types';
import type { MapCard } from '../topology-map/build';

export const ANALYSIS_KINDS = ['attention', 'reliability', 'latency', 'cost', 'changes', 'traffic', 'workload', 'dns',
  'collection', 'none'] as const;
export type AnalysisKind = (typeof ANALYSIS_KINDS)[number];
/** Pages whose figures only their own button asks for: the Decider is not measured on these. */
export const PAGE_KINDS = ['map', 'anomalies', 'agents', 'contributors', 'scorecard', 'report', 'clusters'] as const;
export type PageKind = (typeof PAGE_KINDS)[number];
export type FigureKind = AnalysisKind | PageKind;
export const isPageKind = (kind: unknown): kind is PageKind => PAGE_KINDS.includes(kind as PageKind);
export type { ReportQuery };

/** The filters and thresholds of the page the question is asked from. */
export interface ChatView {
  range: TimeRange; namespace: string; category: string;
  /** An EKS cluster or 'all'. */
  cluster: string;
  retrans: number; timeout: number; sigma: number;
}

/** What a button already knows about its question. */
export interface ChatHint {
  kind: FigureKind; deep?: boolean;
  /** The filters sent with the question hold as they are: its words, such as the name of a monitor, change none. */
  exact?: boolean;
  /** Names, with `@cluster` or without, or card IDs of the map, for `workload`; a monitor, for `collection`. */
  focus?: string[];
  /** The report that is meant, for `report`. */
  report?: ReportQuery;
  /** Filters of the page that do not apply to what the button stands at. Only the browser reads this. */
  view?: Partial<Pick<ChatView, 'range' | 'namespace' | 'category' | 'cluster'>>;
}

/** short: `low`, a few sentences. deep: `medium` over the figures. full: `medium` with all tools, as without figures. */
export type AnswerForm = 'short' | 'deep' | 'full';

/** What a Decider call came to. `unsure`: it answered below the confidence limit. */
export type DeciderState = 'answered' | 'unsure' | 'not_configured' | 'timeout' | 'error' | 'paused';
export interface Decision {
  /** `rule`: a button knew the kind and nobody was asked. */
  by: 'rule' | 'decider';
  state: DeciderState;
  kind: FigureKind | null;
  confidence: number | null;
  deep: boolean;
  resources: boolean;
  ms: number | null;
}

export type FigureUnit =
  | 'text' | 'label' | 'card' | 'ends' | 'category' | 'severity' | 'status' | 'clusterState' | 'signals' | 'anomaly' | 'health' | 'flag'
  | 'bytes' | 'count' | 'perGb' | 'rate' | 'micros' | 'millis' | 'usd' | 'share' | 'change' | 'time' | 'age';
/** A card of the map. `cluster` is there only when the map has several clusters; null: not known. */
export type FigureCard = Pick<MapCard, 'id' | 'box' | 'name'> & { cluster?: string | null };
/** null: not measured. A `change` of null is new, without a value before, and one of '' cannot be compared. A `flag` is 1 or 0. */
export type FigureValue = string | number | null | AttentionSignal[] | FigureCard | Ends | Measured;
export interface FigureFact { labelKey: string; unit: FigureUnit; value: FigureValue }
export interface FigureColumn { labelKey: string; unit: FigureUnit }
export interface FigureTable {
  titleKey: string; columns: FigureColumn[]; rows: FigureValue[][];
  /** Rows there are, of which `rows` holds the first; null: more than these, but how many is not known. */
  total: number | null;
}
/** What the values do not cover, or how to read them. */
export interface FigureNote { key: string; params?: Record<string, string | number> }
export interface Figures {
  kind: FigureKind;
  /** The range of the filters, a fixed period (the last hour, the last hour against the one before, the last collection) or the Korean days of a report. */
  period: TimeRange | 'hourPair' | 'latest' | { from: string; to: string };
  /** Filters that apply to the values; null where there is none. */
  namespace: string | null; category: string | null; cluster: string | null;
  /** What the question asked for, also where the values cannot follow it: the next question goes on from here. */
  filters: Pick<ChatView, 'range' | 'namespace' | 'category' | 'cluster'>;
  facts: FigureFact[];
  tables: FigureTable[];
  notes: FigureNote[];
  /** The page that shows the same values, with range and namespace. */
  href: string;
  sources: ('dynamodb' | 'cloudwatch' | 'athena')[];
}

export type FiguresState = 'shown' | 'none' | 'timeout' | 'error';
export interface FiguresEvent { state: FiguresState; figures: Figures | null; ms: number }

/** A link can set the filters, and the model reads them with the figures: only what can be a name gets in. */
const NAME = { cluster: /^[a-z0-9][a-z0-9_-]{0,99}$/i, namespace: /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/, category: /^[A-Z][A-Z0-9_]{0,39}$/ };
const named = (kind: keyof typeof NAME, value: string) => (NAME[kind].test(value) ? value : 'all');

const record = (input: unknown) => (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
const positive = (v: unknown, fallback: number) =>
  (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback);

/** Every missing or wrong field gets the default of the pages. */
export function parseView(input: unknown): ChatView {
  const rec = record(input);
  const { range, namespace, category, cluster } = parseFilters(rec);
  return {
    range, namespace: named('namespace', namespace), category: named('category', category), cluster: named('cluster', cluster),
    retrans: positive(rec.retrans, DEFAULT_RETRANS_RATE),
    timeout: positive(rec.timeout, DEFAULT_TIMEOUT_RATE),
    sigma: positive(rec.sigma, DEFAULT_SIGMA),
  };
}

const MAX_FOCUS = 4;
const MAX_FOCUS_LENGTH = 300;

/** As long as a namespace and a cluster can be; what they mean is checked by the report itself. */
const MAX_REPORT_TEXT = 63;
const MAX_CLUSTER = 100;

function parseReport(input: unknown): ReportQuery {
  const rec = record(input);
  const text = (name: string, max = MAX_REPORT_TEXT) => {
    const v = rec[name];
    return typeof v === 'string' && v.length > 0 && v.length <= max ? { [name]: v } : {};
  };
  return { ...text('type'), ...text('from'), ...text('to'), ...text('cluster', MAX_CLUSTER), ...text('ns') };
}

/** null unless the kind is one of the lists. */
export function parseHint(input: unknown): ChatHint | null {
  const { kind, deep, exact, focus, report } = record(input);
  if (!isPageKind(kind) && !ANALYSIS_KINDS.includes(kind as AnalysisKind)) return null;
  const names = (Array.isArray(focus) ? focus : [])
    .filter((n): n is string => typeof n === 'string' && n.length > 0 && n.length <= MAX_FOCUS_LENGTH)
    .slice(0, MAX_FOCUS);
  return { kind: kind as FigureKind, deep: deep === true, ...(exact === true ? { exact } : {}), ...(names.length ? { focus: names } : {}),
    ...(kind === 'report' && report ? { report: parseReport(report) } : {}) };
}
