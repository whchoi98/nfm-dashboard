// What the chat page and /api/ai tell each other about one question. No I/O and no server
// module, so both sides import it. Values are data: names, keys, units and raw numbers.
import type { AttentionSignal } from '../analytics/attention';
import { DEFAULT_SIGMA } from '../analytics/anomalies';
import { parseFilters, type TimeRange } from '../analytics/filters';
import { DEFAULT_RETRANS_RATE, DEFAULT_TIMEOUT_RATE } from '../analytics/reliability';
import type { MapCard } from '../topology-map/build';

export const ANALYSIS_KINDS = ['attention', 'reliability', 'latency', 'cost', 'changes', 'traffic', 'workload', 'dns',
  'collection', 'none'] as const;
export type AnalysisKind = (typeof ANALYSIS_KINDS)[number];

/** The filters and thresholds of the page the question is asked from. */
export interface ChatView {
  range: TimeRange; namespace: string; category: string;
  retrans: number; timeout: number; sigma: number;
}

/** What a button already knows about its question. `focus`: names or card IDs of the map, for `workload`. */
export interface ChatHint {
  kind: AnalysisKind; deep?: boolean; focus?: string[];
  /** Filters of the page that do not apply to what the button stands at. Only the browser reads this. */
  view?: Partial<Pick<ChatView, 'range' | 'namespace' | 'category'>>;
}

/** short: `low`, a few sentences. deep: `medium` over the figures. full: `medium` with all tools, as without figures. */
export type AnswerForm = 'short' | 'deep' | 'full';

/** What a Decider call came to. `unsure`: it answered below the confidence limit. */
export type DeciderState = 'answered' | 'unsure' | 'not_configured' | 'timeout' | 'error' | 'paused';
export interface Decision {
  /** `rule`: a button knew the kind and nobody was asked. */
  by: 'rule' | 'decider';
  state: DeciderState;
  kind: AnalysisKind | null;
  confidence: number | null;
  deep: boolean;
  resources: boolean;
  ms: number | null;
}

export type FigureUnit =
  | 'text' | 'label' | 'card' | 'category' | 'severity' | 'status' | 'signals' | 'health'
  | 'bytes' | 'count' | 'perGb' | 'rate' | 'micros' | 'millis' | 'usd' | 'share' | 'change' | 'time' | 'age';
/** A card of the map. `cluster` is there only when several clusters have this name; null: not known. */
export type FigureCard = Pick<MapCard, 'id' | 'box' | 'name'> & { cluster?: string | null };
/** null: not measured. A `change` of null is new, without a value before. */
export type FigureValue = string | number | null | AttentionSignal[] | FigureCard;
export interface FigureFact { labelKey: string; unit: FigureUnit; value: FigureValue }
export interface FigureColumn { labelKey: string; unit: FigureUnit }
export interface FigureTable {
  titleKey: string; columns: FigureColumn[]; rows: FigureValue[][];
  /** Rows there are, of which `rows` holds the first; null: more than these, but how many is not known. */
  total: number | null;
}
/** What the values do not cover, or how to read them. */
export interface FigureNote { key: string; params?: Record<string, number> }
export interface Figures {
  kind: AnalysisKind;
  /** The range of the filters, or a fixed period: the last hour, the last hour against the one before, the last collection. */
  period: TimeRange | 'hourPair' | 'latest';
  /** Filters that apply to the values; null where there is none. */
  namespace: string | null; category: string | null;
  /** What the question asked for, also where the values cannot follow it: the next question goes on from here. */
  filters: Pick<ChatView, 'range' | 'namespace' | 'category'>;
  facts: FigureFact[];
  tables: FigureTable[];
  notes: FigureNote[];
  /** The page that shows the same values, with range and namespace. */
  href: string;
  sources: ('dynamodb' | 'cloudwatch')[];
}

export type FiguresState = 'shown' | 'none' | 'timeout' | 'error';
export interface FiguresEvent { state: FiguresState; figures: Figures | null; ms: number }

const record = (input: unknown) => (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
const positive = (v: unknown, fallback: number) =>
  (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback);

/** Every missing or wrong field gets the default of the pages. */
export function parseView(input: unknown): ChatView {
  const rec = record(input);
  const { range, namespace, category } = parseFilters(rec);
  return {
    range, namespace, category,
    retrans: positive(rec.retrans, DEFAULT_RETRANS_RATE),
    timeout: positive(rec.timeout, DEFAULT_TIMEOUT_RATE),
    sigma: positive(rec.sigma, DEFAULT_SIGMA),
  };
}

const MAX_FOCUS = 4;
const MAX_FOCUS_LENGTH = 300;

/** null unless the kind is one of the list. */
export function parseHint(input: unknown): ChatHint | null {
  const { kind, deep, focus } = record(input);
  if (!ANALYSIS_KINDS.includes(kind as AnalysisKind)) return null;
  const names = (Array.isArray(focus) ? focus : [])
    .filter((n): n is string => typeof n === 'string' && n.length > 0 && n.length <= MAX_FOCUS_LENGTH)
    .slice(0, MAX_FOCUS);
  return { kind: kind as AnalysisKind, deep: deep === true, ...(names.length ? { focus: names } : {}) };
}
