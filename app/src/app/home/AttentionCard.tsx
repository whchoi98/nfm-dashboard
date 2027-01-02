'use client';
// "Needs attention now": the last hour against the hour before, plus CloudWatch
// alarms and degraded monitors. It does not follow the range filter.
import { Bell, CircleCheck, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useClusters } from '@/components/ClusterContext';
import { MIN_EVENTS } from '@/lib/analytics/aggregate';
import {
  ATTENTION_MIN_BYTES,
  buildAttentionView,
  type AlertsPayload,
  type AttentionView,
  type SourceState,
} from '@/lib/analytics/attention';
import { thresholdQuery } from '@/lib/analytics/filters';
import type { AttentionPayload } from '@/lib/attention-now';
import { isStale, neverCollected, type StatusPayload } from '@/lib/collection-status';
import { clockTime, formatBytes } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { IncidentRow } from '@/lib/incidents/types';
import { incidentByTarget } from '@/lib/incidents/view';
import { requestRefresh } from '@/lib/refresh-bus';
import { useSettings } from '@/lib/settings';
import { usePolling, type Polling } from '@/lib/use-polling';
import AttentionPanel from './AttentionPanel';
import AttentionRow from './AttentionRow';

const COLLAPSED_ROWS = 5;
const LIST_ID = 'attention-list';

/** A failed poll stays 'failed' although usePolling still holds that url's older data. */
const stateOf = (p: Polling<unknown>): SourceState =>
  p.error ? 'failed' : p.data ? 'ok' : 'loading';

const textButtonCls =
  'min-h-9 rounded-lg px-2 text-xs font-medium text-secondary underline hover:bg-black/5 dark:hover:bg-white/10';

/** One set of requests feeds both the jump link and the list below the charts. */
export function useAttentionView(status: Polling<StatusPayload>, cluster: string, namespace: string, ready: boolean) {
  const { settings } = useSettings();
  const clusters = useClusters();
  const flow = usePolling<AttentionPayload>(
    ready
      ? `/api/attention?${thresholdQuery(settings)}`
      : null,
  );
  const alerts = usePolling<AlertsPayload>('/api/alerts');
  return buildAttentionView({
    flow: {
      state: stateOf(flow),
      items: flow.data?.items ?? [],
      observed: flow.data?.observed ?? false,
      compared: flow.data?.compared ?? false,
      notCompared: flow.data?.notCompared,
      observedIn: flow.data?.observedIn,
    },
    alerts: { state: stateOf(alerts), data: alerts.data },
    status: {
      state: stateOf(status),
      stale: status.data ? isStale(status.data) : false,
      stats: status.data?.stats ?? null,
    },
    namespace,
    cluster,
    clusters,
  });
}

export default function AttentionCard({
  status,
  cluster,
  namespace,
  category,
  view,
  onClear,
}: {
  status: Polling<StatusPayload>;
  /** The chosen one or 'all'. The list is made for all clusters and filtered here. */
  cluster: string;
  namespace: string;
  /** This list does not follow it, which the card says while one is set. */
  category: string;
  view: AttentionView;
  /** Clears the filters that hide items: namespace and cluster. */
  onClear: () => void;
}) {
  const { t } = useLanguage();
  // Only an addition to the rows: without an answer they are complete and say nothing about it.
  const incidents = usePolling<{ items: IncidentRow[] }>('/api/incidents?state=open');
  const incidentOf = incidentByTarget(incidents.error ? [] : incidents.data?.items ?? []);

  const [expanded, setExpanded] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const opened = view.items.find((i) => i.key === openKey) ?? null;
  const openerRef = useRef<HTMLElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // The item resolved or was filtered out while its panel was open.
  const gone = openKey !== null && opened === null;
  useEffect(() => {
    if (!gone) return;
    setOpenKey(null);
    headingRef.current?.focus();
  }, [gone]);

  const close = useCallback(() => {
    setOpenKey(null);
    const opener = openerRef.current;
    if (opener?.isConnected) opener.focus();
    else headingRef.current?.focus();
  }, []);

  const rows = expanded ? view.items : view.items.slice(0, COLLAPSED_ROWS);
  const cycleTs = status.data?.cycleTs;
  const noticeKey =
    view.notice === 'loading' ? 'common.loading'
    : neverCollected(status) && (view.notice === 'stale' || view.notice === 'failed') ? 'common.collecting'
    : `home.attention.${view.notice}`;
  const collectedAt = cycleTs ? clockTime(cycleTs) : null;

  return (
    <section data-testid="attention-card" className="ui-card [overflow-wrap:anywhere]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="attention" ref={headingRef} tabIndex={-1} className="ui-section-title flex scroll-mt-8 items-center gap-2 md:scroll-mt-20">
          <Bell size={17} aria-hidden />
          {t('home.attention.title')}
          {view.items.length > 0 ? (
            <span aria-hidden className="rounded-md bg-[var(--ui-canvas)] px-2 text-xs tabular-nums text-secondary">
              {view.items.length}
            </span>
          ) : null}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs text-muted">
            {t('home.basis.attention', { min: formatBytes(ATTENTION_MIN_BYTES), n: MIN_EVENTS })}
          </p>
          {view.items.length > COLLAPSED_ROWS ? (
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={LIST_ID}
              onClick={() => setExpanded((e) => !e)}
              // The negative margins keep the header as low as its text and the text on the edge of the card.
              className={`-my-2 -ml-2 sm:-mr-2 sm:ml-0 ${textButtonCls}`}
            >
              {t(expanded ? 'home.attention.showLess' : 'home.attention.showAll')}
            </button>
          ) : null}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {view.notice ? (
          <p className="flex flex-wrap items-center gap-2 text-sm text-secondary">
            {view.notice === 'empty' ? <CircleCheck size={17} className="text-[var(--ui-good)]" aria-hidden /> : null}
            {t(noticeKey)}
            {view.notice === 'empty' && collectedAt ? (
              <span className="ml-2 text-xs text-muted">
                {t('common.collectedAt', { time: collectedAt })}
              </span>
            ) : null}
          </p>
        ) : null}
        {[
          view.failedQueries ? t('home.attention.partial', view.failedQueries) : null,
          view.notCompared ? t('home.attention.notCompared') : null,
          view.lacking.length > 0 ? t('home.attention.lacking', { names: view.lacking.join(', ') }) : null,
          cluster === 'all' && view.silent.length > 0 ? t('home.attention.silentIn', { names: view.silent.join(', ') }) : null,
          view.alertsFailed ? t('home.attention.alertsFailed') : null,
          view.alertsLoading ? t('home.attention.alertsLoading') : null,
        ].map((line) => (line ? (
          <p key={line} className="text-sm text-secondary">{line}</p>
        ) : null))}
        {(view.notice === 'failed' && !neverCollected(status)) || view.alertsFailed ? (
          <button type="button" className="ui-outline flex min-h-9 items-center gap-2 self-start rounded-lg px-3 text-sm" onClick={requestRefresh}>
            <RotateCcw size={14} aria-hidden />
            {t('common.retry')}
          </button>
        ) : null}
        {category !== 'all' ? (
          <p className="text-xs text-muted">{t('home.attention.categoryIgnored')}</p>
        ) : null}

        {rows.length > 0 ? (
          <ul id={LIST_ID} className="flex flex-col divide-y divide-[var(--ui-border)] border-t border-[var(--ui-border)]">
            {rows.map((item) => (
              <AttentionRow
                key={item.key}
                item={item}
                  cluster={cluster}
                incident={incidentOf.get(item.key)}
                onOpen={(opener) => {
                  openerRef.current = opener;
                  setOpenKey(item.key);
                }}
              />
            ))}
          </ul>
        ) : null}

        {view.hidden > 0 ? (
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
            {t('home.attention.hidden', { n: view.hidden })}
            <button type="button" onClick={onClear} className={textButtonCls}>
              {t(namespace === 'all' ? 'home.attention.showOtherClusters' : cluster === 'all' ? 'home.attention.showHidden' : 'home.attention.showHiddenBoth')}
            </button>
          </p>
        ) : null}
      </div>

      {opened ? <AttentionPanel item={opened} cluster={cluster} onClose={close} /> : null}
    </section>
  );
}
