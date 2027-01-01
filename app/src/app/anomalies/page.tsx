'use client';

// /anomalies — baseline-deviation detection across service entities:
// threshold exceedances (retrans/timeout events per GB) plus window-over-window
// spikes (current > σ × prior). Range, namespace and category are the shared
// analytics filters. Thresholds and σ come from useSettings()
// (Settings page, localStorage) and are passed to /api/anomalies as query
// params; the route falls back to the reliability lens defaults when absent.
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { usePolling } from '@/lib/use-polling';
import { useSettings } from '@/lib/settings';
import { lensQuery } from '@/lib/analytics/filters';
import { useAnalyticsFilters } from '@/lib/hooks/useAnalyticsFilters';
import { useNamespaceOptions } from '@/lib/hooks/useNamespaceOptions';
import FilterBar from '@/components/analytics/FilterBar';
import { anomalyValuesText, type Anomaly, type AnomalyKind } from '@/lib/analytics/anomalies';
import { entityLabel, formatCount, formatRate } from '@/lib/format';
import StatusMark from '@/components/cards/StatusMark';
import StatDelta from '@/components/charts/StatDelta';
import Widget from '@/components/analytics/Widget';
import AnomalyDetailPanel from '@/components/analytics/AnomalyDetailPanel';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';
import { LensState } from '@/app/insights/tabs/shared';

interface AnomaliesResponse {
  anomalies: Anomaly[];
  /** The windows were too incomplete to compare; listed rows come from thresholds alone. */
  insufficientPrior?: true;
}

function AnomalyRow({
  anomaly,
  onSelect,
  selected,
}: {
  anomaly: Anomaly;
  onSelect: () => void;
  selected: boolean;
}) {
  const { t } = useLanguage();
  return (
    <li className="col-span-full grid grid-cols-subgrid">
      <button
        type="button"
        data-testid={`anomaly-row-${anomaly.key}`}
        onClick={onSelect}
        aria-pressed={selected}
        className={`col-span-full grid grid-cols-subgrid items-center px-2 py-2 text-left transition-colors ${
          selected ? 'bg-black/10 dark:bg-white/10' : 'hover:bg-black/5 dark:hover:bg-white/5'
        }`}
      >
        <span>
          <StatusMark
            status={anomaly.severity === 'critical' ? 'danger' : 'warn'}
            label={t(`anomalies.severity.${anomaly.severity}`)}
          />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium" title={anomaly.label}>{entityLabel(anomaly.label, t)}</span>
          <span className="block text-xs tabular-nums text-secondary">{anomalyValuesText(anomaly, t)}</span>
        </span>
      </button>
    </li>
  );
}

function AnomaliesPageInner() {
  const { t } = useLanguage();
  const { settings } = useSettings();
  const { filters, setFilter, resetFilters, isDefault, ready } = useAnalyticsFilters();
  const namespaces = useNamespaceOptions();
  const query =
    lensQuery(filters) +
    `&retrans=${settings.retransThreshold}&timeout=${settings.timeoutThreshold}` +
    `&sigma=${settings.anomalySigma}`;
  const { data, error, loading } = usePolling<AnomaliesResponse>(
    ready ? `/api/anomalies${query}` : null,
  );
  const firstLoad = loading && !data;
  const anomalies = data?.anomalies ?? [];
  const notCompared = data?.insufficientPrior === true;
  // Track the selection by its composite id, not the object, so the panel
  // follows the 30s poll: `selected` is re-derived from the LIVE array each
  // render — it picks up updated value/baseline and drops to null (panel
  // auto-closes) once the anomaly resolves and leaves the list.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected =
    anomalies.find((a) => `${a.kind}:${a.metric}:${a.key}` === selectedId) ?? null;

  const counts: Record<AnomalyKind, number> = { retrans: 0, timeout: 0, spike: 0 };
  for (const a of anomalies) counts[a.kind] += 1;
  const unchecked = (kind: AnomalyKind) => !data || (notCompared && counts[kind] === 0);
  const tileStatus = (kind: AnomalyKind) => {
    if (counts[kind] === 0) return 'ok';
    return anomalies.some((a) => a.kind === kind && a.severity === 'critical') ? 'danger' : 'warn';
  };

  return (
    <div data-testid="anomalies-page" className="flex flex-col gap-4">
      <PageHeader
        page="anomalies"
        title={t('anomalies.title')}
        actions={(
          <>
            <Link href="/settings" className="text-sm font-medium underline underline-offset-2">
              {t('nav.settings')}
            </Link>
            <AnalyzeButton topic="anomalies" />
          </>
        )}
      />
      <FilterBar
        filters={filters}
        setFilter={setFilter}
        namespaces={namespaces}
        hide={['metric']}
        onReset={resetFilters}
        isDefault={isDefault}
      />
      <p className="text-xs text-muted">
        {t('anomalies.hint', {
          retrans: formatRate(settings.retransThreshold),
          timeout: formatRate(settings.timeoutThreshold),
          sigma: settings.anomalySigma,
        })}
      </p>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {(['retrans', 'timeout', 'spike'] as const).map((kind) => (
          <StatDelta
            key={kind}
            testId={`anomalies-count-${kind}`}
            label={t(`anomalies.kind.${kind}`)}
            // Without a comparison a zero would claim a check that may not have run.
            value={firstLoad ? '…' : unchecked(kind) ? '—' : formatCount(counts[kind])}
            status={firstLoad || unchecked(kind) ? undefined : tileStatus(kind)}
          />
        ))}
      </div>

      <Widget title={t('anomalies.list')} testId="anomalies-list">
        {/* With no rows the empty label below says it instead. */}
        {notCompared && anomalies.length > 0 ? (
          <p className="mb-2 text-xs text-muted">{t('common.insufficientPrior')}</p>
        ) : null}
        <LensState
          loading={firstLoad}
          error={error}
          empty={anomalies.length === 0}
          emptyLabel={t(notCompared ? 'common.insufficientPrior' : 'anomalies.empty')}
        >
          <ul className="-mx-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 divide-y divide-black/5 dark:divide-white/10">
            {anomalies.map((a) => {
              const id = `${a.kind}:${a.metric}:${a.key}`;
              return (
                <AnomalyRow
                  key={id}
                  anomaly={a}
                  selected={selectedId === id}
                  onSelect={() => setSelectedId(id)}
                />
              );
            })}
          </ul>
        </LensState>
      </Widget>

      {selected && (
        <AnomalyDetailPanel anomaly={selected} cluster={filters.cluster} onClose={() => setSelectedId(null)} />
      )}
    </div>
  );
}

// useSearchParams() (via useAnalyticsFilters) requires a Suspense boundary.
export default function AnomaliesPage() {
  return (
    <Suspense>
      <AnomaliesPageInner />
    </Suspense>
  );
}
