// Incidents: what the judge records about a problem of the operations home (ADR-021). Types and
// values only, so that the browser, the API and the judge (`judge/`) share them.
import type { EntityRefKind } from '../analytics/entity-ranking';
import type { DestCategory } from '../types';

/** Five-minute buckets with events that a rate needs in the last hour before anybody is told. */
export const MIN_EVENT_BUCKETS = 3;
/** Without the problem for this long an incident is stopped, then ended. */
export const STOPPED_AFTER_MIN = 30;
export const ENDED_AFTER_MIN = 24 * 60;
/** A rate this many times its highest one so far is worse, at the earliest this long after a message. */
export const WORSE_FACTOR = 3;
export const WORSE_AFTER_MIN = 60;
export const MESSAGES_A_DAY = 20;
export const REPEAT_DAYS = 7;
export const KNOWN_MAX_DAYS = 30;
/** Some categories are queried every third time only, so this many collections cover all of them. */
export const ALL_CATEGORIES = 3;
export const NOTE_MAX = 1000;

export type RateKind = 'retrans' | 'timeout';
export const INCIDENT_KINDS = ['retrans', 'timeout', 'spike', 'missing', 'nhi'] as const;
export type IncidentKind = (typeof INCIDENT_KINDS)[number];
export const INCIDENT_STATES = ['active', 'stopped', 'ended'] as const;
export type IncidentState = (typeof INCIDENT_STATES)[number];
/** Why nothing was sent: too few buckets, only a spike, marked as known, older than the switch, switched off, day limit. */
export type HeldReason = 'short' | 'spike' | 'known' | 'before' | 'off' | 'limit' | 'refused';

/** Events per GB and the threshold. */
export interface Rate { value: number; bar: number }
export interface TargetRef { key: string; name: string; kind: EntityRefKind | 'monitor'; namespace: string | null }
/** `fresh`: in no incident for 24 hours when it joined. `told`: it was in a message, or in one that was held. */
export interface IncidentTarget extends TargetRef { since: string; fresh: boolean; told: boolean }

export interface HourSums { retrans: number; timeouts: number; bytes: number; buckets: number }
export interface FigureEnd { name: string; pod: string | null; az: string | null; node: string | null; vpc: string | null }
export interface FigureConnection {
  a: FigureEnd; b: FigureEnd; port: number | null; category: DestCategory; cluster: string | null;
  retrans: number; timeouts: number; bytes: number;
}
/** The connections of others on the same node, or between the same two AZs. */
export interface FigureOthers { place: string; connections: number; withEvents: number; events: number; bytes: number }
export interface FigureTarget {
  key: string; name: string; rates: Partial<Record<RateKind, Rate>>; now: HourSums; before: HourSums | null;
}
/** Kept with the incident: the flows themselves are gone after 7 days. */
export interface IncidentFigures {
  at: string; targets: FigureTarget[]; connections: FigureConnection[]; nodes: FigureOthers[]; azs: FigureOthers[];
}

export interface Incident {
  id: string; scope: 'flows' | 'health'; state: IncidentState; outcome: 'quiet' | 'notReturned' | 'unread' | null;
  /** First and last five-minute bucket with events, not the time of the judgement. */
  start: string; last: string; endedAt: string | null;
  targets: IncidentTarget[]; kinds: IncidentKind[]; toldKinds: IncidentKind[];
  peaks: Partial<Record<RateKind, number>>;
  /** How often it stopped and came back. */
  restarts: number;
  /** Which one it is within 7 days for any of its targets, from 1. */
  nth: number;
  noTraffic: boolean; clusters: string[]; vpcs: string[];
  told: boolean; messageAt: string | null; sentAt: string | null; held: HeldReason | null;
  figures: IncidentFigures | null; analysis: { ko: string; en: string; at: string } | null;
}

export type EventKind = 'start' | 'raised' | 'target' | 'kind' | 'worse' | 'stop' | 'restart' | 'end'
  | 'take' | 'release' | 'note' | 'known' | 'unknown';
export interface IncidentEvent {
  incident: string; at: string; kind: EventKind;
  /** From the second event of the same kind at the same time on: 2, 3, ... */
  seq?: number;
  /** Keys of the targets it is about. */
  targets?: string[]; kinds?: IncidentKind[];
  /** The highest rate of these targets for each of these kinds. */
  rates?: Partial<Record<RateKind, Rate>>;
  worse?: { kind: RateKind; value: number; before: number };
  by?: string; text?: string; until?: string;
  delivery?: 'pending' | 'sent' | 'held'; held?: HeldReason; sentAt?: string;
}
/** A target and a kind that nobody needs to hear about until `until`. */
export interface Known { target: string; kind: IncidentKind; until: string; by: string }

export type Outbox =
  | { kind: 'events'; at: string; refs: { id: string; at: string; event: EventKind; seq?: number }[] }
  | { kind: 'more' | 'summary'; at: string };
export interface JudgeState {
  /** Counts the writes: a write is refused when somebody else wrote in between. */
  rev: number;
  cycleTs: string | null; healthAt: string | null;
  /** Incidents that have not ended: minutes without the problem, since when a missing service is missing, and when a monitor last had a value. */
  open: { id: string; absent: number; gone: Record<string, string>; read?: string }[];
  /** Targets of the last 7 days: their incidents, each with the time when it last had a problem of the target. */
  targets: Record<string, Record<string, string>>;
  sendingSince: string | null; day: { date: string; messages: number; more: boolean }; summaryDay: string | null;
  outbox: Outbox[]; lastMessageAt: string | null;
}
/** What the other parts of the dashboard show of the judge. */
export interface JudgeStatus { cycleTs: string | null; sending: boolean; waitingSince: string | null; lastMessageAt: string | null }

export type IncidentRow = Omit<Incident, 'figures' | 'analysis'> & { owner: string | null };
export interface IncidentDetail { incident: Incident; owner: string | null; events: IncidentEvent[]; known: Known[] }
export type IncidentAction =
  | { action: 'take' | 'release' | 'unknown' } | { action: 'note'; text: string } | { action: 'known'; until: string };
