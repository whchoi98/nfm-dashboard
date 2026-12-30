'use client';
// /topology: the namespace map (MapView), or the adjacency matrix (MatrixView).
import { Suspense, useState } from 'react';
import PageIntro from '@/components/PageIntro';
import { switchCls, switchGroupCls } from '@/components/topology/map/MapToolbar';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import MapView from './MapView';
import MatrixView from './MatrixView';

const VIEWS = [['map', 'topology.viewMap'], ['matrix', 'topology.viewMatrix']] as const;

export default function TopologyPage() {
  const { t } = useLanguage();
  const [view, setView] = useState<'map' | 'matrix'>('map');
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">{t('nav.topology')}</h1>
        <div role="group" aria-label={t('topology.view')} className={switchGroupCls}>
          {VIEWS.map(([v, label]) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              data-testid={`topology-view-${v}`}
              className={switchCls(view === v)}
            >
              {t(label)}
            </button>
          ))}
        </div>
      </div>
      <PageIntro page="topology" />
      {/* useSearchParams (filters, ?focus=) needs a Suspense boundary. */}
      <Suspense>{view === 'map' ? <MapView /> : <MatrixView />}</Suspense>
    </div>
  );
}
