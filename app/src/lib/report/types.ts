// The answer of /api/reports/period: numbers and codes, no sentences. text.ts writes the words.
import type { DestCategory } from '../types';
import type { Period } from './period';

export interface Counts { bytes: number; retransmissions: number; timeouts: number }
/**
 * prior is null when there is no prior period, not when it had nothing (0). Of a pair it is also null when
 * its cluster was not collected well enough in both periods.
 */
export interface Compared<T> { current: T; prior: T | null }

/** One 5-minute bucket after the other that is missing: first one, how many, and when data came again. */
export interface Gap { from: number; buckets: number; until: number }
export interface Received { received: number; expected: number }
export interface Coverage {
  buckets: Compared<Received>;
  /** The longest gaps of the period, in order of time. */
  gaps: Gap[];
  gapCount: number;
  /** The monitors that reported in the period, with their number of buckets. */
  monitors: { name: string; received: number }[];
  /** With clusters: those that have too little data in one of the periods, so that their pairs are not compared. */
  lacking?: string[];
}

/** counts is null when nothing at all was recorded on that day. */
export interface DayRow { day: string; counts: Counts | null }
export interface Daily {
  days: { current: DayRow[]; prior: DayRow[] };
  totals: Compared<Counts>;
  categories: (Compared<Counts> & { category: DestCategory })[];
}

export interface NamespaceRow extends Compared<Counts> { namespace: string } // '' = no namespace at either end
export interface Namespaces { top: NamespaceRow[]; count: number; options: string[] }

/** The two ends of a pair: `w:<namespace>/<workload>`, `i:<instance>`, `a:<address>` or `x:<category>`. */
export interface Ends { a: string; b: string; /** How many addresses are behind an `x:` end. */ addresses: number }
export interface Pair extends Ends, Compared<Counts> {
  /** Estimated dollars. */
  usd: Compared<number>;
  /** The billed category with the most bytes; null when the pair costs nothing. */
  billedCategory: DestCategory | null;
  /** Bytes of this period in the billed categories; `current.bytes` has the others too. */
  billedBytes: number;
}
export interface Pairs {
  traffic: Pair[]; retransmissions: Pair[]; timeouts: Pair[]; cost: Pair[];
  count: number;
}

export type ActionKind = 'failure' | 'retransmissions' | 'timeouts' | 'surge' | 'drop' | 'cost';
export type Severity = 'critical' | 'warn' | 'info';
export interface Action extends Ends, Compared<Counts> {
  kinds: ActionKind[];
  severity: Severity;
  /** No threshold was exceeded on the last day of the period. */
  ended: boolean;
  /** Days of the period on which a threshold was exceeded; 0 for a change of traffic or cost. */
  badDays: number;
  /** First and last 5-minute bucket with such events on those days, in UTC milliseconds. */
  first: number | null;
  last: number | null;
  /** A threshold was exceeded in the prior period too; null when that is not known. */
  sinceBefore: boolean | null;
  /** Events per GB on the days over that threshold; null with too little traffic for a rate. */
  retransRate: number | null;
  timeoutRate: number | null;
  /** Pods with timeouts. */
  pods: number;
  usd: Compared<number>;
}
/** What to repair (a threshold was exceeded) and what changed (traffic, cost), with the number of all found. */
export interface Actions { problems: Action[]; problemCount: number; changes: Action[]; changeCount: number }

export interface CloudWatch {
  /** Microseconds, over the hourly means of the monitors. */
  rttP50: Compared<number | null>;
  rttP95: Compared<number | null>;
  /** Hours in which a monitor reported a problem of the AWS network. */
  degradedHours: Compared<number | null>;
}

/** A part is null when it could not be read. */
export interface PeriodReport {
  period: Period;
  namespace: string | null;
  /** The EKS cluster it is about; null: all of them. */
  cluster: string | null;
  madeAt: number;
  /** There is no prior period because the cluster was not collected then. */
  priorUncollected?: true;
  coverage: Coverage | null;
  daily: Daily | null;
  namespaces: Namespaces | null;
  pairs: Pairs | null;
  actions: Actions | null;
  /** 'scoped': CloudWatch has these values per monitor, not per namespace. */
  cloudwatch: CloudWatch | null | 'scoped';
}
