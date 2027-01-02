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
import { lensQuery, thresholdQuery } from '@/lib/analytics/filters';
import { useAnalyticsFilters } from '@/lib/hooks/useAnalyticsFilters';
import { useNamespaceOptions } from '@/lib/hooks/useNamespaceOptions';
import FilterBar from '@/components/analytics/FilterBar';
import { anomalyValuesText, type Anomaly, type AnomalyKind } from '@/lib/analytics/anomalies';
import { MIN_EVENTS, MIN_JUDGED_BYTES } from '@/lib/analytics/aggregate';
import type { ErrorRates } from '@/lib/analytics/reliability';
import { anomalyTargets } from '@/lib/analytics/target-groups';
import { entityLabel, formatBytes, formatCount, formatRate } from '@/lib/format';
import RateScatter from '@/components/charts/RateScatter';
import StatDelta from '@/components/charts/StatDelta';
import Widget from '@/components/analytics/Widget';
import AnomalyDetailPanel from '@/components/analytics/AnomalyDetailPanel';
import TargetGroups, { TargetCells, targetRowCls } from '@/components/analytics/TargetGroups';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';
import { switchCls, switchGroupCls } from '@/components/ui/Controls';
import { LensState } from '@/app/insights/tabs/shared';

interface AnomaliesResponse {
  anomalies: Anomaly[];
  /** Absent when nothing was checked. */
  rates?: ErrorRates;
  /** The windows were too incomplete to compare; listed rows come from thresholds alone. */
  insufficientPrior?: true;
}

/** Every target with such an event by its traffic: why one is listed, and how far the others are from it. */
function RatesChart({ rates, anomalies, thresholds, onSelect }: {
  rates: ErrorRates;
  anomalies: Anomaly[];
  thresholds: Record<'retrans' | 'timeout', number>;
  onSelect: (key: string) => void;
}) {
  const { t } = useLanguage();
  const [kind, setKind] = useState<'retrans' | 'timeout'>('retrans');
  const severity = new Map(anomalies.flatMap((a) => (a.kind === kind ? [[a.key, a.severity] as const] : [])));
  const marks = rates.points.map((p) => ({ key: p.key, label: entityLabel(p.label, t), bytes: p.bytes, status: severity.get(p.key) ?? null,
    ...(kind === 'retrans' ? { events: p.retransmissions, rate: p.retransRate } : { events: p.timeouts, rate: p.timeoutRate }) })).filter((m) => m.events > 0);
  return (
    <Widget title={t('anomalies.chart.title')} testId="anomalies-rates" actions={(
      <div role="group" aria-label={t('anomalies.chart.metric')} className={switchGroupCls}>
        {(['retrans', 'timeout'] as const).map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={switchCls(kind === k)}>{t(`anomalies.kind.${k}`)}</button>
        ))}
      </div>
    )}>
      <LensState loading={false} error={null} empty={marks.length === 0} emptyLabel={t(`anomalies.chart.none.${kind}`)}>
        <p className="mb-3 text-xs text-muted">{t('anomalies.chart.note', { n: MIN_EVENTS, bytes: formatBytes(MIN_JUDGED_BYTES) })}</p>
        <RateScatter marks={marks} threshold={thresholds[kind]} minBytes={MIN_JUDGED_BYTES} eventsLabel={t(`anomalies.kind.${kind}`)}
          label={t(`anomalies.chart.label.${kind}`, { n: marks.length })} onSelect={onSelect} />
        <p className="mt-2 text-xs text-muted">{t(`anomalies.chart.rest.${kind}`, { n: marks.length, rest: rates.total - marks.length })}</p>
      </LensState>
    </Widget>
  );
}

function AnomaliesPageInner() {
  const { t } = useLanguage();
  const { settings } = useSettings();
  const { filters, setFilter, applyFilters, resetFilters, isDefault, ready } = useAnalyticsFilters();
  const namespaces = useNamespaceOptions();
  const query = `${lensQuery(filters)}&${thresholdQuery(settings)}`;
  const { data, error, loading } = usePolling<AnomaliesResponse>(
    ready ? `/api/anomalies${query}` : null,
  );
  const firstLoad = loading && !data;
  const anomalies = data?.anomalies ?? [];
  const notCompared = data?.insufficientPrior === true;
  const targets = anomalyTargets(anomalies);
  // Track the selection by its key, not the object, so the panel follows the
  // 30s poll: `selected` is re-derived from the LIVE array each render — it
  // picks up updated values and drops to null (panel auto-closes) once the
  // target resolves and leaves the list.
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selected = targets.find((a) => a.key === selectedKey) ?? null;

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
        tools={ready ? { context: { page: '/anomalies' }, onApply: applyFilters } : undefined}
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
            analysisHint={{ kind: 'anomalies' }}
          />
        ))}
      </div>

      {data?.rates ? (
        <RatesChart rates={data.rates} anomalies={anomalies} onSelect={setSelectedKey}
          thresholds={{ retrans: settings.retransThreshold, timeout: settings.timeoutThreshold }} />
      ) : null}

      <Widget title={t('anomalies.list')} testId="anomalies-list"
        actions={targets.length > 0 ? <span className="text-xs tabular-nums text-muted">{t('anomalies.targets', { n: targets.length })}</span> : undefined}>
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
          <TargetGroups items={targets} cluster={filters.cluster}>
            {(target, nameOf) => {
              const open = () => setSelectedKey(target.key);
              const lines = target.anomalies.map((a) => anomalyValuesText(a, t));
              return (
                <li key={target.key} data-testid={`anomaly-row-${target.key}`} onClick={open}
                  className={`${targetRowCls} cursor-pointer py-2 text-left transition-colors ${
                    selectedKey === target.key ? 'bg-black/10 dark:bg-white/10' : 'hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  <TargetCells severity={target.severity} name={nameOf(entityLabel(target.label, t))}
                    detail={{ selected: selectedKey === target.key, open }} lines={lines}
                    analysis={{ subject: target.label, evidence: lines.join(', '),
                      hint: { kind: 'workload', focus: [target.label] } }} />
                </li>
              );
            }}
          </TargetGroups>
        </LensState>
      </Widget>

      {selected && (
        <AnomalyDetailPanel target={selected} cluster={filters.cluster} onClose={() => setSelectedKey(null)} />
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
