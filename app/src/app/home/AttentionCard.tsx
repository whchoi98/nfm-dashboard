'use client';
// "Needs attention now": the last hour against the hour before, plus CloudWatch
// alarms and degraded monitors. It does not follow the range filter.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildAttentionView,
  type AlertsPayload,
  type AttentionItem,
  type SourceState,
} from '@/lib/analytics/attention';
import { isStale, type StatusPayload } from '@/lib/collection-status';
import { useLanguage } from '@/lib/i18n/LanguageContext';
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
  'min-h-9 rounded-lg px-2 text-xs font-medium text-ink/70 underline hover:bg-black/5 dark:text-white/70 dark:hover:bg-white/10';

export default function AttentionCard({
  status,
  namespace,
  category,
  ready,
  onClearNamespace,
}: {
  status: Polling<StatusPayload>;
  namespace: string;
  /** This list does not follow it, which the card says while one is set. */
  category: string;
  /** False until the saved filters and settings are read. */
  ready: boolean;
  onClearNamespace: () => void;
}) {
  const { t } = useLanguage();
  const { settings } = useSettings();
  const flow = usePolling<{ items: AttentionItem[]; observed: boolean; compared: boolean }>(
    ready
      ? `/api/attention?retrans=${settings.retransThreshold}&timeout=${settings.timeoutThreshold}&sigma=${settings.anomalySigma}`
      : null,
  );
  const alerts = usePolling<AlertsPayload>('/api/alerts');
  const view = buildAttentionView({
    flow: {
      state: stateOf(flow),
      items: flow.data?.items ?? [],
      observed: flow.data?.observed ?? false,
      compared: flow.data?.compared ?? false,
    },
    alerts: { state: stateOf(alerts), data: alerts.data },
    status: {
      state: stateOf(status),
      stale: status.data ? isStale(status.data) : false,
      stats: status.data?.stats ?? null,
    },
    namespace,
  });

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
  // Before the first cycle the data is neither late nor broken, there is none yet.
  const neverCollected = !status.error && status.data !== null && status.data.cycleTs === null;
  const noticeKey =
    view.notice === 'loading' ? 'common.loading'
    : neverCollected && (view.notice === 'stale' || view.notice === 'failed') ? 'common.collecting'
    : `home.attention.${view.notice}`;
  const collectedAt = cycleTs
    ? new Date(cycleTs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
    : null;

  return (
    <section data-testid="attention-card" className="ui-hairline rounded-card bg-surface p-4 dark:bg-white/5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 ref={headingRef} tabIndex={-1} className="ui-section-title">
          {t('home.attention.title')}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs text-ink/60 dark:text-white/60">{t('home.basis.hourPair')}</p>
          {view.items.length > COLLAPSED_ROWS ? (
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={LIST_ID}
              onClick={() => setExpanded((e) => !e)}
              // The negative margin keeps the header as low as its text.
              className={`-my-2 ${textButtonCls}`}
            >
              {t(expanded ? 'home.attention.showLess' : 'home.attention.showAll')}
            </button>
          ) : null}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {view.notice ? (
          <p className="text-sm text-ink/70 dark:text-white/70">
            {t(noticeKey)}
            {view.notice === 'empty' && collectedAt ? (
              <span className="ml-2 text-xs text-ink/60 dark:text-white/60">
                {t('common.collectedAt', { time: collectedAt })}
              </span>
            ) : null}
          </p>
        ) : null}
        {[
          view.failedQueries ? t('home.attention.partial', view.failedQueries) : null,
          view.notCompared ? t('home.attention.notCompared') : null,
          view.alertsFailed ? t('home.attention.alertsFailed') : null,
          view.alertsLoading ? t('home.attention.alertsLoading') : null,
        ].map((line) => (line ? (
          <p key={line} className="text-sm text-ink/70 dark:text-white/70">{line}</p>
        ) : null))}
        {category !== 'all' ? (
          <p className="text-xs text-ink/60 dark:text-white/60">{t('home.attention.categoryIgnored')}</p>
        ) : null}

        {rows.length > 0 ? (
          <ul id={LIST_ID} className="flex flex-col gap-2">
            {rows.map((item) => (
              <AttentionRow
                key={item.key}
                item={item}
                onOpen={(opener) => {
                  openerRef.current = opener;
                  setOpenKey(item.key);
                }}
              />
            ))}
          </ul>
        ) : null}

        {view.hidden > 0 ? (
          <p className="flex flex-wrap items-center gap-2 text-xs text-ink/60 dark:text-white/60">
            {t('home.attention.hidden', { n: view.hidden })}
            <button type="button" onClick={onClearNamespace} className={textButtonCls}>
              {t('home.attention.showHidden')}
            </button>
          </p>
        ) : null}
      </div>

      {opened ? <AttentionPanel item={opened} onClose={close} /> : null}
    </section>
  );
}
