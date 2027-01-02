'use client';
// Right slide-over of one incident (the look of AttentionPanel): facts, what a person can do,
// figures of the start, first analysis, timeline and notes.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import { searchHref, topologyHref } from '@/app/home/links';
import { LensState } from '@/app/insights/tabs/shared';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import StatusMark from '@/components/cards/StatusMark';
import { SecondaryButton } from '@/components/ui/Controls';
import { formatBytes, formatRate, koreanMinute } from '@/lib/format';
import { useClusterChoice } from '@/lib/hooks/useClusterChoice';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { HOUR_BUCKETS } from '@/lib/incidents/observe';
import { eventText, incidentName, kindsText, RATES } from '@/lib/incidents/text';
import {
  MESSAGES_A_DAY, type FigureConnection, type HeldReason, type HourSums, type Incident, type IncidentAction, type IncidentDetail, type IncidentFigures,
  type IncidentRow, type IncidentTarget,
} from '@/lib/incidents/types';
import { questionAbout, timeline, type TimelineEntry } from '@/lib/incidents/view';
import { usePolling } from '@/lib/use-polling';
import { ActionError, IncidentActions, NoteForm } from './IncidentActions';

const linkCls =
  'inline-flex min-h-9 items-center justify-center whitespace-nowrap rounded-lg border border-black/10 px-4 text-sm font-medium text-secondary hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10';

/** Only a problem that goes on stands out. */
export function StateMark({ incident }: { incident: IncidentRow | Incident }) {
  const { state, noTraffic, outcome } = incident;
  const { t } = useLanguage();
  const more = outcome === 'notReturned' || outcome === 'unread' ? `incidents.${outcome}` : noTraffic ? 'incidents.noTraffic' : null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <StatusMark status={state === 'active' ? 'warn' : 'unknown'} label={t(`incidents.state.${state}`)}
        analysis={{ subject: incidentName(incident), evidence: [kindsText(t, incident.kinds), koreanMinute(incident.start), incident.id].join(', '),
          hint: { kind: incident.scope === 'health' ? 'collection' : 'workload', focus: incident.targets.map((target) => target.name),
            view: { range: '1h', namespace: 'all', category: 'all', cluster: incident.clusters.length === 1 ? incident.clusters[0] : 'all' } } }} />
      {more ? <span className="text-xs text-muted">{t(more)}</span> : null}
    </span>
  );
}

function Section({ title, note, testId, children }: { title: string; note?: string; testId: string; children: ReactNode }) {
  return (
    <section data-testid={testId} className="flex flex-col gap-2 border-t border-[var(--ui-border)] pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        {note ? <span className="text-xs tabular-nums text-muted">{note}</span> : null}
      </div>
      {children}
    </section>
  );
}

/** When the message went out, or why there is none. */
function useMessageText() {
  const { t } = useLanguage();
  return (sentAt: string | null | undefined, held: HeldReason | null | undefined) => (sentAt ? t('incidents.message.sent', { time: koreanMinute(sentAt) })
    : held ? t(`incidents.held.${held}`, { n: MESSAGES_A_DAY }) : t('incidents.message.waits'));
}

function Facts({ incident, owner }: { incident: Incident; owner: string | null }) {
  const { t } = useLanguage();
  const message = useMessageText();
  const facts = ([
    ['incidents.row.targets', incident.targets.map((x) => x.name).join(', ')],
    ['incidents.col.kinds', kindsText(t, incident.kinds)],
    ['incidents.row.start', koreanMinute(incident.start)],
    ['incidents.col.last', koreanMinute(incident.last)],
    ['incidents.col.ended', incident.endedAt ? koreanMinute(incident.endedAt) : null],
    ['incidents.col.restarts', t('incidents.panel.restarts', { n: incident.restarts })],
    ['incidents.row.repeat', incident.nth > 1 ? t('incidents.repeat.nth', { n: incident.nth }) : t('incidents.repeat.first')],
    ['incidents.col.message', message(incident.sentAt, incident.held)],
    ['incidents.col.owner', owner ?? t('incidents.noOwner')],
  ] as const).filter(([, value]) => value !== null);
  return (
    <dl data-testid="incident-facts" className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
      {facts.map(([label, value]) => (
        <div key={label} className="col-span-full grid grid-cols-subgrid">
          <dt className="text-muted">{t(label)}</dt>
          <dd className="break-words tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Figures({ figures }: { figures: IncidentFigures }) {
  const { t } = useLanguage();
  const counts = ({ retrans, timeouts, bytes }: Pick<HourSums, 'retrans' | 'timeouts' | 'bytes'>) =>
    [t('incidents.hour.retrans', { n: retrans }), t('incidents.hour.timeout', { n: timeouts }), t('incidents.hour.bytes', { bytes: formatBytes(bytes) })].join(', ');
  const hour = (s: HourSums) => `${counts(s)}, ${t('incidents.hour.buckets', { all: HOUR_BUCKETS, n: s.buckets })}`;
  const place = ({ category, port, a, b }: FigureConnection) => {
    const zones = [...new Set([a.az, b.az])].filter((az) => az !== null).sort();
    return [t(`category.${category}`), port === null ? null : t('incidents.panel.port', { port: String(port) }),
      zones.length ? t('incidents.place.azs', { names: zones.join(', ') }) : null].filter(Boolean).join(', ');
  };
  return (
    <Section title={t('incidents.panel.figures')} note={t('incidents.panel.figuresAt', { time: koreanMinute(figures.at) })} testId="incident-figures">
      <ul className="flex flex-col gap-3 text-xs">
        {figures.targets.map((x) => (
          <li key={x.key} className="flex flex-col gap-0.5">
            <p className="break-all text-sm font-medium">{x.name}</p>
            {RATES.flatMap((kind) => {
              const rate = x.rates[kind];
              return rate ? [<p key={kind} className="tabular-nums">{t('anomalies.text.rate', { metric: t(`incidents.kind.${kind}`), value: formatRate(rate.value), threshold: formatRate(rate.bar) })}</p>] : [];
            })}
            <p className="tabular-nums text-secondary">{hour(x.now)}</p>
            {x.before ? <p className="tabular-nums text-muted">{t('incidents.panel.before', { values: hour(x.before) })}</p> : null}
          </li>
        ))}
      </ul>
      {figures.connections.length ? (
        <>
          <h4 className="mt-1 text-xs font-semibold text-muted">{t('incidents.panel.connections')}</h4>
          <ul className="flex flex-col gap-3 text-xs">
            {figures.connections.map((c, i) => (
              <li key={i} className="flex flex-col gap-0.5">
                <p className="break-all text-sm">{`${c.a.name} ↔ ${c.b.name}`}</p>
                <p className="tabular-nums text-secondary">{counts(c)}</p>
                <p className="text-muted">{place(c)}</p>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Section>
  );
}

function TimelineLine({ entry, incident }: { entry: TimelineEntry; incident: Incident }) {
  const { t } = useLanguage();
  const message = useMessageText();
  const time = koreanMinute(entry.at);
  const day = !('event' in entry);
  // The message about the start is among the facts.
  const later = !day && entry.event.delivery && entry.event.kind !== 'start' ? entry.event : null;
  return (
    <li className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-3 text-xs">
      <span className="tabular-nums text-muted">{day ? time.slice(0, 10) : time}</span>
      <span className="flex flex-col gap-0.5">
        <span className="whitespace-pre-wrap break-words">
          {day ? [t('incidents.panel.stops', { n: entry.stops }), t('incidents.panel.again', { n: entry.restarts })].join(', ') : eventText(t, entry.event, incident)}
        </span>
        {later ? <span className="text-muted">{message(later.sentAt, later.held)}</span> : null}
      </span>
    </li>
  );
}

/** The page that shows a target as it is now. */
function targetLink({ kind, name }: IncidentTarget, cluster: string): { href: string; label: string } {
  if (kind === 'monitor') return { href: `/monitors/${encodeURIComponent(name)}`, label: 'incidents.act.openMonitor' };
  // Instances and addresses are not on the map.
  return kind === 'service' || kind === 'pod' ? { href: topologyHref(name, cluster), label: 'anomalies.detail.openTopology' }
    : { href: searchHref(name), label: 'home.attention.openSearch' };
}

type Failed = { place: 'note' | 'actions'; text: string };

export default function IncidentPanel({ id, onClose, onWritten }: { id: string; onClose: () => void; onWritten: () => void }) {
  const { t, lang } = useLanguage();
  const { cluster } = useClusterChoice();
  const url = `/api/incidents/${encodeURIComponent(id)}`;
  const { data, error, refresh } = usePolling<IncidentDetail>(url);
  // The answer to a write holds until the next one of the poll.
  const [answer, setAnswer] = useState<{ detail: IncidentDetail; over: IncidentDetail | null } | null>(null);
  const [failed, setFailed] = useState<Failed | null>(null);
  const [busy, setBusy] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const latest = useRef(data);
  latest.current = data;
  const detail = answer && answer.over === data ? answer.detail : data;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Another layer (the chat, the quick jump) may have taken this Escape, and a note must not get lost.
      const inField = e.target instanceof HTMLElement && e.target.matches('input, textarea');
      if (e.key === 'Escape' && !e.defaultPrevented && !inField) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    // The button that was used may be gone.
    if (answer && document.activeElement === document.body) closeRef.current?.focus();
  }, [answer]);

  const send = async (action: IncidentAction): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setFailed(null);
    try {
      const res = await fetch(url, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(action) });
      if (!res.ok) throw new Error(res.status === 409 ? 'conflict' : res.status === 401 ? 'unauthorized' : 'failed');
      setAnswer({ detail: await res.json() as IncidentDetail, over: latest.current });
      refresh();
      onWritten();
      return true;
    } catch (e) {
      const known = e instanceof Error && ['conflict', 'unauthorized'].includes(e.message) ? e.message : 'failed';
      setFailed({ place: action.action === 'note' ? 'note' : 'actions', text: t(`incidents.act.${known}`) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const incident = detail?.incident;
  const question = incident ? questionAbout(t, incident, Date.now()) : null;
  const link = incident?.targets[0] ? targetLink(incident.targets.find((x) => x.told) ?? incident.targets[0], cluster) : null;
  const others = incident ? incident.targets.length - 1 : 0;
  const name = incident ? incidentName(incident) : t('nav.incidents');
  const title = others > 0 ? t('incidents.moreTargets', { names: name, n: others }) : name;

  return (
    <>
      <div className="fixed inset-0 z-[55] bg-black/20 dark:bg-black/40" onClick={onClose} aria-hidden />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid="incident-panel"
        className="fixed inset-y-0 right-0 z-[55] flex w-full flex-col gap-4 overflow-y-auto bg-surface p-5 shadow-xl dark:bg-ink sm:w-[30rem]"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="min-w-0 break-all text-base font-semibold">{title}</h2>
          <button
            ref={closeRef}
            type="button"
            aria-label={t('anomalies.detail.close')}
            onClick={onClose}
            className="shrink-0 rounded-lg p-1 text-muted hover:bg-black/5 hover:text-ink dark:hover:bg-white/10 dark:hover:text-white"
          >
            <X size={16} strokeWidth={1.5} aria-hidden />
          </button>
        </div>

        {!detail || !incident ? (
          error ? (
            <div className="flex flex-col items-start gap-3 text-sm">
              <p>{t(error === 'not found' ? 'incidents.panel.missing' : 'incidents.panel.failed')}</p>
              <SecondaryButton onClick={onClose}>{t('incidents.panel.back')}</SecondaryButton>
            </div>
          ) : <LensState loading error={null}>{null}</LensState>
        ) : (
          <>
            <StateMark incident={incident} />
            <Facts incident={incident} owner={detail.owner} />
            <div className="flex flex-wrap gap-2">
              <IncidentActions detail={detail} send={send} />
              {link ? <Link href={link.href} className={linkCls}>{t(link.label)}</Link> : null}
              {question ? <AnalyzeButton {...question} /> : null}
            </div>
            <ActionError text={failed?.place === 'actions' ? failed.text : null} />
            {incident.figures ? <Figures figures={incident.figures} /> : null}
            {incident.analysis ? (
              <Section title={t('incidents.analysis')} testId="incident-analysis">
                <p className="whitespace-pre-wrap text-sm leading-relaxed">{incident.analysis[lang]}</p>
              </Section>
            ) : null}
            <Section title={t('incidents.panel.timeline')} testId="incident-timeline">
              <ul className="flex flex-col gap-2">
                {timeline(detail.events).map((entry, i) => <TimelineLine key={`${entry.at}-${i}`} entry={entry} incident={incident} />)}
              </ul>
            </Section>
            <NoteForm send={send} error={failed?.place === 'note' ? failed.text : null} />
          </>
        )}
      </aside>
    </>
  );
}
