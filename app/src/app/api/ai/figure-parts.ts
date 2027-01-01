// What all readers of figures share: how a table is made and what a reader gets.
import { withQuery } from '@/app/home/links';
import type { AnalyticsFilters } from '@/lib/analytics/filters';
import type { Scope } from '@/lib/chat/scope';
import type {
  ChatView, FigureCard, FigureColumn, FigureKind, Figures, FigureTable, FigureUnit, FigureValue, ReportQuery,
} from '@/lib/chat/types';
import type { MapCard, TopologyMap } from '@/lib/topology-map/build';
import { hasSeveralClusters } from '@/lib/topology-map/layout';

/** Rows of a table: the answer stands below it. */
const ROWS = 5;

export interface FiguresRequest {
  kind: FigureKind;
  question: string;
  view: ChatView;
  /** Targets that a button names; without them the names in the question count. */
  focus: string[];
  report?: ReportQuery;
  /** The filters of `view` hold, whatever words the question has. */
  exact?: boolean;
  deep: boolean;
  /** The question was stopped. */
  signal?: AbortSignal;
}
export type Read = <T>(handler: Handler, query?: string) => Promise<T>;
export interface Context extends Omit<FiguresRequest, 'signal'> { scope: Scope; filters: AnalyticsFilters; read: Read }
export type Part = Pick<Figures, 'tables' | 'href'> & Partial<Pick<Figures, 'period' | 'namespace' | 'category' | 'cluster' | 'facts' | 'notes' | 'sources'>>;

export type Handler = (req: Request) => Promise<Response>;

export const column = (labelKey: string, unit: FigureUnit): FigureColumn => ({ labelKey, unit });
export const TARGET = column('insights.reliability.colEntity', 'label');
export const BYTES = column('insights.reliability.colBytes', 'bytes');
export const RETRANS = column('metric.RETRANSMISSIONS', 'count');
export const TIMEOUTS = column('metric.TIMEOUTS', 'count');
export const CATEGORY = column('filter.category', 'category');
export const NAMESPACE = column('filter.namespace', 'label');
export const COST = column('chat.figures.c.usd', 'usd');
export const STATUS = column('chat.figures.c.health', 'status');

/** `cut`: the handler answers only the first rows, so how many more there are is not known. */
export function table<R>(
  titleKey: string, rows: R[], columns: [FigureColumn, (row: R) => FigureValue][], cut = false, limit = ROWS,
): FigureTable {
  return {
    titleKey: `chat.figures.t.${titleKey}`, columns: columns.map(([c]) => c),
    total: cut && rows.length > limit ? null : rows.length,
    rows: rows.slice(0, limit).map((row) => columns.map(([, value]) => value(row))),
  };
}

export const active = (value: string) => (value === 'all' ? null : value);
/** For a link: the cluster of the figures. All of them are named too where the page has chosen one, which would stay. */
export const clusterParam = ({ filters, view }: Pick<Context, 'filters' | 'view'>) =>
  (filters.cluster === 'all' && view.cluster === 'all' ? undefined : filters.cluster);
/** The page with the range and the filters of the figures. */
export const page = (path: string, ctx: Context, params: Record<string, string> = {}) => withQuery(path, {
  ...params, range: ctx.filters.range,
  namespace: active(ctx.filters.namespace) ?? undefined, category: active(ctx.filters.category) ?? undefined,
  cluster: clusterParam(ctx),
});
export const byNumber = <R>(...values: ((row: R) => number)[]) => (x: R, y: R) => {
  for (const value of values) if (value(x) !== value(y)) return value(y) - value(x);
  return 0;
};

/** Cards by name; the cluster is there only when the map has several. */
export function cardNames(map: TopologyMap) {
  const fullKey = (c: MapCard) => `${c.box.kind}/${c.box.name}/${c.name}`;
  const count = new Map<string, number>();
  for (const c of map.cards) count.set(fullKey(c), (count.get(fullKey(c)) ?? 0) + 1);
  const homonyms = (c: MapCard) => count.get(fullKey(c)) ?? 0;
  const several = hasSeveralClusters(map.cards);
  const hasCluster = (c: MapCard) => homonyms(c) > 1 || (several && c.box.kind === 'namespace');
  return {
    homonyms,
    label: (c: MapCard): FigureCard => ({ id: c.id, box: c.box, name: c.name, ...(hasCluster(c) ? { cluster: c.box.cluster } : {}) }),
  };
}
