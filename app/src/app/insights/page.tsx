'use client';
// Insights hub (Phase 4 Task 4a): sticky global FilterBar + tab strip over the
// active tab's bento grid of lens widgets (Datadog timeboard composition).
// Tabs live in the TABS registry so Task 4b can append latency/dependencies/dns
// entries without touching the shell; only the ACTIVE tab component mounts, so
// each lens is fetched on demand.
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { useAnalyticsFilters } from '@/lib/hooks/useAnalyticsFilters';
import { useNamespaceOptions } from '@/lib/hooks/useNamespaceOptions';
import PageIntro from '@/components/PageIntro';
import FilterBar from '@/components/analytics/FilterBar';
import { HoverSyncProvider } from '@/components/analytics/HoverSync';
import CostTab from './tabs/CostTab';
import ReliabilityTab from './tabs/ReliabilityTab';
import LatencyTab from './tabs/LatencyTab';
import DependenciesTab from './tabs/DependenciesTab';
import DnsTab from './tabs/DnsTab';
import EfficiencyTab from './tabs/EfficiencyTab';
import ScorecardTab from './tabs/ScorecardTab';
import MoversTab from './tabs/MoversTab';
import type { TabProps } from './tabs/shared';

interface TabDef {
  key: string;
  labelKey: string;
  Comp: React.ComponentType<TabProps>;
}

// Tab registry — only the ACTIVE tab component mounts, so each lens is
// fetched on demand.
const TABS: TabDef[] = [
  { key: 'cost', labelKey: 'insights.tab.cost', Comp: CostTab },
  { key: 'reliability', labelKey: 'insights.tab.reliability', Comp: ReliabilityTab },
  { key: 'latency', labelKey: 'insights.tab.latency', Comp: LatencyTab },
  { key: 'dependencies', labelKey: 'insights.tab.dependencies', Comp: DependenciesTab },
  { key: 'dns', labelKey: 'insights.tab.dns', Comp: DnsTab },
  { key: 'efficiency', labelKey: 'insights.tab.efficiency', Comp: EfficiencyTab },
  { key: 'scorecard', labelKey: 'insights.tab.scorecard', Comp: ScorecardTab },
  { key: 'movers', labelKey: 'insights.tab.movers', Comp: MoversTab },
];

export default function InsightsPage() {
  // useAnalyticsFilters (via useSearchParams) requires a Suspense boundary
  // above it during prerender — the fallback flashes at most one frame.
  return (
    <Suspense fallback={<HubFallback />}>
      <InsightsHub />
    </Suspense>
  );
}

function HubFallback() {
  const { t } = useLanguage();
  return (
    <p className="py-8 text-center text-sm text-ink/40 dark:text-white/40">{t('common.loading')}</p>
  );
}

function InsightsHub() {
  const { t } = useLanguage();
  const searchParams = useSearchParams();
  const { filters, setFilter, resetFilters, isDefault, ready } = useAnalyticsFilters();

  // Active tab lives in ?tab= (default 'cost'); component state is the source
  // of truth after hydration, the URL is kept in sync for deep links.
  const urlTab = searchParams?.get('tab');
  const [tab, setTab] = useState<string>(
    TABS.some((x) => x.key === urlTab) ? (urlTab as string) : TABS[0].key,
  );

  // A link to another tab can arrive while the hub is open (quick jump).
  const [seenUrlTab, setSeenUrlTab] = useState(urlTab);
  if (urlTab !== seenUrlTab) {
    setSeenUrlTab(urlTab);
    if (TABS.some((x) => x.key === urlTab)) setTab(urlTab as string);
  }

  // Cluster/metric are hidden — the hub does not wire them.
  const namespaces = useNamespaceOptions();

  const selectTab = (key: string) => {
    setTab(key);
    if (typeof window === 'undefined') return;
    const q = new URLSearchParams(window.location.search);
    q.set('tab', key);
    // Not router.replace: a filter changed before that navigation commits would drop ?tab=.
    window.history.replaceState(null, '', `${window.location.pathname}?${q}`);
  };

  const active = TABS.find((x) => x.key === tab) ?? TABS[0];
  const ActiveComp = active.Comp;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-lg font-semibold">{t('nav.insights')}</h1>
      <PageIntro page="insights" />

      <FilterBar
        filters={filters}
        setFilter={setFilter}
        namespaces={namespaces}
        hide={['cluster', 'metric']}
        onReset={resetFilters}
        isDefault={isDefault}
      />

      <div className="flex flex-wrap gap-1" role="group" aria-label={t('nav.insights')}>
        {TABS.map(({ key, labelKey }) => {
          const isActive = key === active.key;
          return (
            <button
              key={key}
              type="button"
              data-testid={`insights-tab-${key}`}
              aria-pressed={isActive}
              onClick={() => selectTab(key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                isActive
                  ? 'bg-ink text-white dark:bg-white dark:text-ink'
                  : 'text-ink/60 hover:bg-black/5 dark:text-white/60 dark:hover:bg-white/10'
              }`}
            >
              {t(labelKey)}
            </button>
          );
        })}
      </div>

      {/* Shared crosshair context for the active tab's timeseries widgets. */}
      <HoverSyncProvider>
        {/* A tab fetches on mount, so mount it only once the saved filters are known. */}
        {ready ? <ActiveComp filters={filters} /> : <HubFallback />}
      </HoverSyncProvider>
    </div>
  );
}
