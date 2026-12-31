'use client';

// /alerts — live CloudWatch alarm states + the derived event feed built from
// signals the dashboard already collects (NHI degradation, reliability
// breaches, collection gaps, retrans/timeout spikes). Polls /api/alerts.
import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { useClusterChoice } from '@/lib/hooks/useClusterChoice';
import { usePolling } from '@/lib/use-polling';
import type { AlarmState } from '@/lib/cw-alarms';
import type { AlertEvent, AlertSeverity } from '@/lib/alerts';
import type { CompositeRow } from '@/lib/analytics/composite-conditions';
import { withQuery } from '@/app/home/links';
import { entityLabel, formatNumber, formatRate, timeAgo } from '@/lib/format';
import ClusterSelect from '@/components/analytics/ClusterSelect';
import Widget from '@/components/analytics/Widget';
import { LensState } from '@/app/insights/tabs/shared';
import StatusMark, { type MarkStatus } from '@/components/cards/StatusMark';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';

interface AlertsResponse {
  alarms: AlarmState[];
  events: AlertEvent[];
  composite: CompositeRow[];
  compared?: boolean;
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
        {event.href ? (
          <Link href={event.href} className="font-medium underline underline-offset-2">
            {t('alerts.view')}
          </Link>
        ) : null}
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
}: {
  rows: CompositeRow[];
  /** False when the windows were too incomplete to compare, so no entity was checked. */
  compared?: boolean;
}) {
  const { t } = useLanguage();
  if (rows.length === 0) {
    return (
      <p
        data-testid="alerts-composite-empty"
        className="ui-empty flex h-32 items-center justify-center text-sm text-muted"
      >
        {t(compared ? 'alerts.composite.empty' : 'common.insufficientPrior')}
      </p>
    );
  }
  return (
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
  );
}

function SourceNote({ text }: { text: string }) {
  return <p className="mb-2 text-xs text-muted">{text}</p>;
}

export default function AlertsPage() {
  const { t } = useLanguage();
  const { cluster, setCluster, ready } = useClusterChoice();
  const one = cluster !== 'all';
  const { data, error, loading } = usePolling<AlertsResponse>(
    ready ? withQuery('/api/alerts', { cluster: one ? cluster : undefined }) : null,
  );
  const alarms = data?.alarms ?? [];
  const events = data?.events ?? [];
  const composite = data?.composite ?? [];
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
          {metricsNote && (events.length > 0 || data?.compared === false) ? <SourceNote text={metricsNote} /> : null}
          <LensState
            loading={loading && !data}
            error={error}
            empty={events.length === 0}
            // Spikes were not looked for, so "no events" would claim too much.
            emptyLabel={data?.compared === false ? t('common.insufficientPrior') : metricsNote ?? t('alerts.noEvents')}
          >
            <ul className={`${listCls} grid-cols-[auto_minmax(0,1fr)_auto]`}>
              {events.map((e) => (
                <EventRow key={e.id} event={e} />
              ))}
            </ul>
          </LensState>
        </Widget>
      </div>

      <Widget title={t('alerts.composite.title')} testId="alerts-composite">
        <LensState loading={loading && !data} error={error}>
          <CompositeConditions rows={composite} compared={data?.compared} />
        </LensState>
      </Widget>
    </div>
  );
}
