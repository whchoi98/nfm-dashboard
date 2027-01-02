'use client';

// /alerts — live CloudWatch alarm states, events (degraded monitors, failed
// collection) and the services and servers to check, which are those of the
// operations home with the same severity (ADR-025). Polls /api/alerts.
import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { useClusterChoice } from '@/lib/hooks/useClusterChoice';
import { usePolling } from '@/lib/use-polling';
import type { AlarmState } from '@/lib/cw-alarms';
import type { AlertEvent, AlertSeverity } from '@/lib/alerts';
import { ATTENTION_MIN_BYTES, type AttentionItem } from '@/lib/analytics/attention';
import type { CompositeRow } from '@/lib/analytics/composite-conditions';
import { thresholdQuery } from '@/lib/analytics/filters';
import { useSettings } from '@/lib/settings';
import { searchHref, topologyHref } from '@/app/home/links';
import { signalText } from '@/app/home/signals';
import { entityLabel, formatBytes, formatNumber, formatRate, timeAgo } from '@/lib/format';
import ClusterSelect from '@/components/analytics/ClusterSelect';
import TargetGroups, { TargetCells, targetRowCls } from '@/components/analytics/TargetGroups';
import Widget from '@/components/analytics/Widget';
import { LensState } from '@/app/insights/tabs/shared';
import StatusMark, { type MarkStatus } from '@/components/cards/StatusMark';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';

interface AlertsResponse {
  alarms: AlarmState[];
  events: AlertEvent[];
  targets: AttentionItem[];
  /** The last hour holds data, and both hours were complete enough to look for changes. */
  observed: boolean;
  compared: boolean;
  /** The clusters for which that does not hold although the others were compared. */
  notCompared: string[];
  /** The clusters without data of the last hour. */
  silent: string[];
  /** How many targets the chosen cluster leaves out. */
  hidden: number;
  /** Sources that could not be read: 'alarms', 'metrics'. */
  unavailable?: string[];
}

const SEVERITY_STATUS: Record<AlertSeverity, MarkStatus> = { critical: 'danger', warn: 'warn', info: 'ok' };

/** Only an alarm that went off is a problem; no data yet is not. */
const ALARM_MARK: Record<string, { status: MarkStatus; label: string }> = {
  ALARM: { status: 'danger', label: 'alerts.state.alarm' },
  OK: { status: 'ok', label: 'alerts.state.ok' },
};
const ALARM_UNKNOWN: { status: MarkStatus; label: string } = { status: 'unknown', label: 'alerts.state.insufficient' };

// The marks of a list share one column, so the names start at the same place.
const listCls = 'grid gap-x-3 divide-y divide-black/5 dark:divide-white/10';
const rowCls = 'col-span-full grid grid-cols-subgrid items-center py-2 first:pt-0 last:pb-0';

function EventRow({ event }: { event: AlertEvent }) {
  const { t } = useLanguage();
  const measured = event.measured && t(event.measured.key, event.measured.params);
  return (
    <li className={rowCls}>
      <span><StatusMark status={SEVERITY_STATUS[event.severity]} label={t(`alerts.severity.${event.severity}`)} /></span>
      <div className="min-w-0">
        <p className="text-sm font-medium">{t(event.title)}</p>
        {event.label ? (
          <p className="truncate text-xs text-secondary" title={event.label}>
            {entityLabel(event.label, t)}
          </p>
        ) : null}
        {measured ? <p className="text-xs tabular-nums text-secondary">{measured}</p> : null}
      </div>
      <div className="flex flex-col items-end gap-1 text-xs">
        <span className="tabular-nums text-muted">{timeAgo(event.ts, t)}</span>
        <Link href={event.href} className="font-medium underline underline-offset-2">
          {t('alerts.view')}
        </Link>
      </div>
    </li>
  );
}

/**
 * G5 — composite-condition view: entities breaching >=2 signals at once
 * (high retransmission rate AND a large window-over-window volume drop).
 * A dashboard signal, NOT a CloudWatch alarm.
 */
export function CompositeConditions({
  rows,
  compared = true,
  notes = [],
}: {
  rows: CompositeRow[];
  /** False when the windows were too incomplete to compare, so no entity was checked. */
  compared?: boolean;
  /** What was left out although the others were compared. */
  notes?: string[];
}) {
  const { t } = useLanguage();
  if (rows.length === 0) {
    return (
      <p
        data-testid="alerts-composite-empty"
        className="ui-empty flex h-32 items-center justify-center text-sm text-muted"
      >
        {!compared ? t('common.insufficientPrior') : notes.length > 0 ? notes.join('. ') : t('alerts.composite.empty')}
      </p>
    );
  }
  return (
    <>
      {notes.map((text) => <SourceNote key={text} text={text} />)}
      <ul data-testid="alerts-composite-list" className={`${listCls} grid-cols-[auto_minmax(0,1fr)]`}>
        {rows.map((r) => (
          <li key={r.key} className={rowCls}>
            <span><StatusMark status={SEVERITY_STATUS[r.severity]} label={t(`alerts.severity.${r.severity}`)} /></span>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium" title={r.label}>
                {entityLabel(r.label, t)}
              </p>
              <p className="flex flex-wrap gap-x-4 text-xs tabular-nums text-secondary">
                {r.conditions.map((c) => (
                  <span key={c}>
                    {c === 'retrans'
                      ? t('alerts.condition.retrans', { rate: formatRate(r.retransRate) })
                      : t('alerts.condition.volumeDrop', { pct: formatNumber(Math.abs(r.volumeDeltaPct), 0) })}
                  </span>
                ))}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The targets whose signals include the composite one, as its own section lists them. */
const compositeRows = (targets: AttentionItem[]): CompositeRow[] => targets.flatMap((i) => i.signals
  .filter((s) => s.kind === 'composite')
  .map((s) => ({ key: i.key, label: i.name, conditions: ['retrans', 'volumeDrop'], severity: s.severity,
    retransRate: s.value ?? 0, volumeDeltaPct: s.changePct ?? 0 })));

function SourceNote({ text }: { text: string }) {
  return <p className="mb-2 text-xs text-muted">{text}</p>;
}

export default function AlertsPage() {
  const { t } = useLanguage();
  const { settings } = useSettings();
  const { cluster, setCluster, ready } = useClusterChoice();
  const one = cluster !== 'all';
  const { data, error, loading } = usePolling<AlertsResponse>(
    ready ? `/api/alerts?${thresholdQuery(settings)}${one ? `&cluster=${encodeURIComponent(cluster)}` : ''}` : null,
  );
  const alarms = data?.alarms ?? [];
  const events = data?.events ?? [];
  const targets = data?.targets ?? [];
  // What was not looked for, said instead of "none".
  const named = (key: string, names: string[] = []) => (names.length > 0 ? [t(key, { names: names.join(', ') })] : []);
  const leftOut = [...named('home.attention.lacking', data?.notCompared), ...named('home.attention.silentIn', data?.silent)];
  const unchecked = !data || data.observed === false ? [t(one ? 'home.attention.silent' : 'home.attention.failed')]
    : [...(data.compared ? [] : [t('home.attention.notCompared')]), ...leftOut];
  // A list that could not be read in full must not say "none".
  const alarmsNote = data?.unavailable?.includes('alarms') ? t('alerts.alarmsUnavailable') : null;
  const metricsNote = data?.unavailable?.includes('metrics') ? t('alerts.metricsUnavailable') : null;

  return (
    <div data-testid="alerts-page" className="flex flex-col gap-4">
      <PageHeader page="alerts" title={t('alerts.title')}
        actions={<AnalyzeButton topic="alerts" view={{ namespace: 'all' }} />} />

      <div className="flex flex-wrap items-end gap-3 empty:hidden">
        <ClusterSelect value={cluster} onChange={setCluster} />
        {one ? <p className="min-h-9 content-center text-xs text-muted">{t('alerts.allClusters')}</p> : null}
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Widget title={t('alerts.alarms')} testId="alerts-alarms">
          {alarmsNote && alarms.length > 0 ? <SourceNote text={alarmsNote} /> : null}
          <LensState
            loading={loading && !data}
            error={error}
            empty={alarms.length === 0}
            emptyLabel={alarmsNote ?? t('alerts.noAlarms')}
          >
            <ul className={`${listCls} grid-cols-[auto_minmax(0,1fr)]`}>
              {alarms.map((a) => {
                const mark = ALARM_MARK[a.stateValue] ?? ALARM_UNKNOWN;
                return (
                  <li key={a.name} className={rowCls}>
                    <span><StatusMark status={mark.status} label={t(mark.label)} /></span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium" title={a.name}>
                        {a.name}
                      </p>
                      <p className="truncate text-xs text-muted">
                        {[a.metricName, a.updatedAt ? timeAgo(a.updatedAt, t) : null]
                          .filter(Boolean)
                          .join(', ')}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </LensState>
        </Widget>

        <Widget title={t('alerts.events')} testId="alerts-events">
          {metricsNote && events.length > 0 ? <SourceNote text={metricsNote} /> : null}
          <LensState
            loading={loading && !data}
            error={error}
            empty={events.length === 0}
            emptyLabel={metricsNote ?? t('alerts.noEvents')}
          >
            <ul className={`${listCls} grid-cols-[auto_minmax(0,1fr)_auto]`}>
              {events.map((e) => (
                <EventRow key={e.id} event={e} />
              ))}
            </ul>
          </LensState>
        </Widget>
      </div>

      <Widget title={t('alerts.targets')} testId="alerts-targets" wrap
        actions={<p className="text-xs text-muted">{t('alerts.basis', { min: formatBytes(ATTENTION_MIN_BYTES) })}</p>}>
        {data?.hidden ? <SourceNote text={t('home.attention.hidden', { n: data.hidden })} /> : null}
        {targets.length > 0 ? unchecked.map((text) => <SourceNote key={text} text={text} />) : null}
        <LensState
          loading={loading && !data}
          error={error}
          empty={targets.length === 0}
          emptyLabel={unchecked.join('. ') || t('alerts.noTargets')}
        >
          <TargetGroups items={targets} cluster={cluster}>
            {(target, nameOf) => (
              <li key={target.key} className={`${targetRowCls} py-2`}>
                <TargetCells severity={target.severity} name={nameOf(target.name)} lines={target.signals.map((s) => signalText(t, s))} />
                <Link
                  // Only what has a Kubernetes name is on the topology.
                  href={target.kind === 'service' || target.kind === 'pod' ? topologyHref(target.name, cluster) : searchHref(target.name)}
                  aria-label={`${t('alerts.view')}: ${target.name}`}
                  className="text-xs font-medium underline underline-offset-2"
                >
                  {t('alerts.view')}
                </Link>
              </li>
            )}
          </TargetGroups>
        </LensState>
      </Widget>

      <Widget title={t('alerts.composite.title')} testId="alerts-composite">
        <LensState loading={loading && !data} error={error}>
          <CompositeConditions rows={compositeRows(targets)} compared={data?.observed && data.compared} notes={leftOut} />
        </LensState>
      </Widget>
    </div>
  );
}
