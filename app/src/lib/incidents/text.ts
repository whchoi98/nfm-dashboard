// The texts of incidents: messages, the daily summary and the lines of the timeline (ADR-021).
// Pure functions. Times are Korean, because a message is read outside of the dashboard.
import { formatBytes, formatNumber, formatRate, koreanMinute } from '../format';
import type { T } from '../i18n/translate';
import { isKnown, koreanDay } from './delivery';
import { HOUR_BUCKETS } from './observe';
import {
  MESSAGES_A_DAY, type FigureConnection, type Incident, type IncidentEvent, type IncidentKind, type IncidentRow, type Known, type Rate, type RateKind,
} from './types';

export interface Message { subject: string; body: string }

/** SNS takes a subject of less than 100 characters, a chat notification a text of 8,000. */
const SUBJECT_MAX = 99;
const CHAT_MAX = 8000;
const NAMES = 3;
const SUMMARY_LINES = 20;
const DAY_MS = 24 * 3600_000;
export const RATES: RateKind[] = ['retrans', 'timeout'];
/** Which change of an incident its headline names. */
const WEIGHT: IncidentEvent['kind'][] = ['start', 'raised', 'worse', 'kind', 'target'];

type Named = Pick<Incident, 'targets'>;

const oneLine = (text: string) => text.replace(/\p{Cc}+/gu, ' ');
const nameOf = (inc: Named, key: string) => oneLine(inc.targets.find((t) => t.key === key)?.name ?? key.slice(key.indexOf(':') + 1));
const namesOf = (inc: Named, e: IncidentEvent) => (e.targets ?? []).map((key) => nameOf(inc, key));
const link = (appUrl: string, id?: string) => `${appUrl.replace(/\/+$/, '')}/incidents${id ? `?id=${encodeURIComponent(id)}` : ''}`;

function listed(t: T, names: string[]): string {
  const text = names.slice(0, NAMES).join(', ');
  return names.length > NAMES ? t('incidents.moreTargets', { names: text, n: names.length - NAMES }) : text;
}

/** All targets of it, the first three by name. */
export const targetsText = (t: T, inc: Named): string => listed(t, inc.targets.map((x) => oneLine(x.name)));

/** The first target that somebody was told of stands for the incident. */
export const incidentName = (inc: Named): string => oneLine((inc.targets.find((x) => x.told) ?? inc.targets[0])?.name ?? '');

export const kindsText = (t: T, kinds: IncidentKind[]): string => kinds.map((k) => t(`incidents.kind.${k}`)).join(', ');

/** One line of the timeline. */
export function eventText(t: T, e: IncidentEvent, inc: Named): string {
  const by = e.by ?? '';
  if (e.kind === 'note') return t('incidents.event.note', { by, text: e.text ?? '' });
  const problems = (e.kinds ?? []).map((k) => {
    const rate = k === 'retrans' || k === 'timeout' ? e.rates?.[k] : undefined;
    return rate ? `${t(`incidents.kind.${k}`)} ${formatRate(rate.value)}` : t(`incidents.kind.${k}`);
  });
  const what = [listed(t, namesOf(inc, e)), ...problems].filter(Boolean).join(', ');
  return t(`incidents.event.${e.kind}`, { by, what, before: formatRate(e.worse?.before), until: koreanMinute(e.until) });
}

// ---------------------------------------------------------------- one incident in a message

const isStart = (e: IncidentEvent) => e.kind === 'start' || e.kind === 'raised';
/** How far above the threshold; health that AWS reports as degraded has no value and comes first. */
const severity = (events: IncidentEvent[]) => Math.max(...events.map((e) => {
  if (e.kinds?.includes('nhi')) return Infinity;
  return Math.max(0, ...RATES.flatMap((k) => e.rates?.[k] ?? []).map((r) => r.value / r.bar));
}));
const isCritical = (events: IncidentEvent[]) => events.some((e) => e.kinds?.some((k) => k !== 'missing'));

function where(t: T, inc: Incident, names: string[]): string {
  const linked = names.length === 2 && inc.figures?.connections.some((c) => names.includes(c.a.name) && names.includes(c.b.name) && c.a.name !== c.b.name);
  return linked ? t('incidents.where.between', { a: names[0], b: names[1] }) : t('incidents.where.at', { names: listed(t, names) });
}

/** The problem in sentences, with value and threshold. */
function sentences(t: T, inc: Incident, e: IncidentEvent): string[] {
  const names = namesOf(inc, e);
  const lines = e.kind === 'target' || e.kind === 'kind' ? [t(`incidents.say.${e.kind}`)] : [];
  for (const kind of e.kinds ?? []) {
    if (kind === 'missing') {
      const before = isStart(e) ? inc.figures?.targets.find((x) => e.targets?.includes(x.key))?.before : null;
      lines.push([t('incidents.say.missing', { names: listed(t, names) }),
        before?.bytes && names.length === 1 ? t('incidents.say.missingBefore', { bytes: gigabytes(before.bytes) }) : ''].filter(Boolean).join(' '));
    } else if (kind === 'nhi') {
      lines.push(t('incidents.say.nhi', { names: listed(t, names) }));
    } else if (kind !== 'spike') {
      const rate: Rate | undefined = e.rates?.[kind];
      lines.push(t(`incidents.say.${!rate ? 'noValue' : e.worse ? 'worse' : 'rate'}`, {
        where: where(t, inc, names), kind: t(`incidents.per.${kind}`), value: Math.round(rate?.value ?? 0), bar: rate?.bar ?? 0,
        before: Math.round(e.worse?.before ?? 0),
      }));
    }
  }
  return lines;
}

/** In GB, because the rates are per GB. */
const gigabytes = (bytes: number) => (bytes < 10_000_000 ? formatBytes(bytes) : `${formatNumber(bytes / 1e9, bytes < 10e9 ? 2 : 0)}GB`);

function lastHour(t: T, inc: Incident, e: IncidentEvent): string | null {
  const kinds = RATES.filter((k) => e.kinds?.includes(k));
  const worst = inc.figures?.targets.filter((x) => e.targets?.includes(x.key))
    .sort((x, y) => severity([{ ...e, rates: y.rates }]) - severity([{ ...e, rates: x.rates }]))[0];
  if (!worst || !kinds.length) return null;
  const { now } = worst;
  return [
    ...kinds.map((k) => t(`incidents.hour.${k}`, { n: k === 'retrans' ? now.retrans : now.timeouts })),
    t('incidents.hour.bytes', { bytes: gigabytes(now.bytes) }), t('incidents.hour.buckets', { all: HOUR_BUCKETS, n: now.buckets }),
  ].join(', ');
}

/** Where the connections with events are. */
function zones(t: T, connections: FigureConnection[]): string | null {
  const pairs = connections.map((c) => [...new Set([c.a.az, c.b.az])].sort());
  const names = [...new Set(pairs.flat())].filter((az) => az !== null).sort();
  if (!names.length) return null;
  // One pair of zones, and both ends of every connection in it.
  if (new Set(pairs.map(String)).size > 1 || pairs[0].includes(null)) return t('incidents.place.azs', { names: names.join(', ') });
  return names.length === 1 ? t('incidents.place.inside', { az: names[0] }) : t('incidents.place.between', { a: names[0], b: names[1] });
}

function place(t: T, inc: Incident, atStart: boolean): string | null {
  const connections = atStart ? (inc.figures?.connections ?? []).filter((c) => c.retrans + c.timeouts > 0) : [];
  const nodes = new Set(connections.flatMap((c) => [c.a.node, c.b.node]).filter(Boolean)).size;
  return [
    inc.clusters.length ? t('incidents.place.clusters', { names: inc.clusters.join(', ') }) : null,
    inc.vpcs.length ? t('incidents.place.vpcs', { names: inc.vpcs.join(', ') }) : null,
    zones(t, connections), nodes ? t('incidents.place.nodes', { n: nodes }) : null,
  ].filter(Boolean).join(', ') || null;
}

function details(t: T, inc: Incident, events: IncidentEvent[], appUrl: string): string {
  const start = events.find(isStart);
  const rows = ([
    ['targets', start ? null : targetsText(t, inc)],
    ['start', koreanMinute(inc.start)],
    ['hour', start ? lastHour(t, inc, start) : null],
    ['place', place(t, inc, start !== undefined)],
    ['repeat', inc.nth > 1 ? t('incidents.repeat.nth', { n: inc.nth }) : t('incidents.repeat.first')],
  ] as const).flatMap(([key, text]) => (text ? [[t(`incidents.row.${key}`), text] as const] : []));
  const width = Math.max(...rows.map(([label]) => label.length)) + 2;
  return [
    events.flatMap((e) => sentences(t, inc, e)).join('\n'),
    rows.map(([label, text]) => label.padEnd(width) + text).join('\n'),
    // Messages are Korean, whatever `t` is used in a test.
    start && inc.analysis ? `${t('incidents.analysis')}\n${inc.analysis.ko.trim()}` : null,
    t('incidents.details', { url: link(appUrl, inc.id) }),
  ].filter(Boolean).join('\n\n');
}

/** Both ends of a name stay: names of one team begin alike and differ at the end. */
function cut(name: string, max: number): string {
  if (name.length <= max) return name;
  const head = Math.ceil((max - 3) / 2);
  return `${name.slice(0, head)}...${name.slice(name.length - (max - 3 - head))}`;
}

function headline(t: T, inc: Incident, events: IncidentEvent[], max: number): string {
  const e = [...events].sort((x, y) => WEIGHT.indexOf(x.kind) - WEIGHT.indexOf(y.kind))[0];
  const kinds = e.kinds ?? [];
  // A target that is new to the reader must not stand for the incident that they know.
  const before = inc.targets.filter((x) => e.kind !== 'target' || !e.targets?.includes(x.key));
  return t(`incidents.headline.${isStart(e) ? 'start' : e.kind}`, {
    name: cut(incidentName(before.length ? { targets: before } : inc), max), target: cut(namesOf(inc, e)[0] ?? '', max),
    what: kinds.map((k) => t(`incidents.title.${k}`)).join(', '),
    kinds: kinds.map((k) => (k === 'retrans' || k === 'timeout' ? t(`incidents.per.${k}`) : t(`incidents.kind.${k}`))).join(', '),
  });
}

/** One message for everything that one judgement has to tell, the most severe incident first. */
export function eventsMessage(t: T, parts: { incident: Incident; events: IncidentEvent[] }[], appUrl: string): Message {
  const sorted = [...parts].sort((x, y) => Number(isCritical(y.events)) - Number(isCritical(x.events))
    || severity(y.events) - severity(x.events) || x.incident.start.localeCompare(y.incident.start) || x.incident.id.localeCompare(y.incident.id));
  const [{ incident, events }] = sorted;
  const level = t(`alerts.severity.${isCritical(events) ? 'critical' : 'warn'}`);
  const subject = (max: number) => {
    const text = t('incidents.subject.level', { level, text: headline(t, incident, events, max) });
    return sorted.length > 1 ? t('incidents.subject.others', { text, n: sorted.length - 1 }) : text;
  };
  let max = SUBJECT_MAX;
  while (max > 5 && subject(max).length > SUBJECT_MAX) max -= 1;
  const texts = sorted.map((p, i) => {
    const text = details(t, p.incident, p.events, appUrl);
    return sorted.length > 1 ? `${i + 1}. ${headline(t, p.incident, p.events, Infinity)}\n${text}` : text;
  });
  return { subject: subject(max).slice(0, SUBJECT_MAX), body: texts.join('\n\n') };
}

/** The last message of a day with too many of them. */
export const moreMessage = (t: T, appUrl: string): Message => ({
  subject: t('incidents.subject.more'),
  body: `${t('incidents.more.body', { n: MESSAGES_A_DAY })}\n\n${t('incidents.history', { url: link(appUrl) })}`,
});

// ---------------------------------------------------------------- the daily summary

const SECTIONS = [['active', 'active'], ['stopped', 'stopped'], ['ended', 'endedDay']] as const;

/** Null when there is nothing to list. `basis`: the newest data that was judged. */
export function summaryMessage(
  t: T, { basis, incidents, known, now, appUrl }: { basis: string; incidents: IncidentRow[]; known: Known[]; now: string; appUrl: string },
): Message | null {
  const lately = (at: string | null) => at !== null && Date.parse(now) - Date.parse(at) <= DAY_MS;
  const current = incidents.filter((i) => i.state !== 'ended' || lately(i.endedAt));
  const told = current.filter((i) => i.told);
  const marked = told.filter((i) => isKnown(known, i.targets.filter((x) => x.told).map((x) => x.key), i.toldKinds, now));
  const toList = told.filter((i) => !marked.includes(i)).sort((x, y) => x.start.localeCompare(y.start) || x.id.localeCompare(y.id));
  if (!toList.length) return null;
  const recorded = current.filter((i) => !i.told && lately(i.last)).length;

  const line = (i: IncidentRow) => `- ${[
    t('incidents.summary.line', {
      names: listed(t, i.targets.filter((x) => x.told).map((x) => oneLine(x.name))), kinds: kindsText(t, i.toldKinds), start: koreanMinute(i.start),
      owner: i.owner ? t('incidents.summary.owner', { name: i.owner }) : t('incidents.summary.noOwner'),
    }),
    i.outcome === 'notReturned' || i.outcome === 'unread' ? t(`incidents.summary.${i.outcome}`) : i.noTraffic ? t('incidents.summary.noTraffic') : null,
  ].filter(Boolean).join(', ')}`;
  const sections = SECTIONS.map(([state, title]) => ({ state, title, rows: toList.filter((i) => i.state === state) })).filter((s) => s.rows.length);
  const left = marked.length && recorded ? t('incidents.summary.knownAndRecorded', { known: marked.length, recorded })
    : marked.length ? t('incidents.summary.known', { n: marked.length })
      : recorded ? t('incidents.summary.recorded', { n: recorded }) : null;
  return {
    subject: t('incidents.subject.summary', {
      day: koreanDay(now), counts: sections.map((s) => t(`incidents.summary.${s.state}`, { n: s.rows.length })).join(', '),
    }),
    body: [
      t('incidents.summary.basis', { time: koreanMinute(basis) }),
      ...sections.map(({ title, rows }) => [
        t(`incidents.summary.${title}`, { n: rows.length }), ...rows.slice(0, SUMMARY_LINES).map(line),
        ...(rows.length > SUMMARY_LINES ? [`- ${t('incidents.summary.others', { n: rows.length - SUMMARY_LINES })}`] : []),
      ].join('\n')),
      left, t('incidents.history', { url: link(appUrl) }),
    ].filter(Boolean).join('\n\n'),
  };
}

/**
 * The body for `MessageStructure: 'json'`: a text for mail, and for the HTTPS endpoint of Amazon Q
 * Developer in chat applications its custom notification, so that a Slack channel needs no change here.
 */
export function snsPayload({ subject, body }: Message): string {
  const description = body.length > CHAT_MAX ? `${body.slice(0, CHAT_MAX - 3)}...` : body;
  const chat = { version: '1.0', source: 'custom', content: { textType: 'client-markdown', title: subject, description } };
  return JSON.stringify({ default: body, email: body, https: JSON.stringify(chat) });
}
