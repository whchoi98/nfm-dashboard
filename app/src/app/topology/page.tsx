'use client';
// /topology: the namespace map (MapView), or the adjacency matrix (MatrixView).
import { Suspense, useState } from 'react';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';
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
      <PageHeader
        page="topology"
        title={t('nav.topology')}
        actions={(
          <>
            <AnalyzeButton topic="topology" />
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
          </>
        )}
      />
      {/* useSearchParams (filters, ?focus=) needs a Suspense boundary. */}
      <Suspense>{view === 'map' ? <MapView /> : <MatrixView />}</Suspense>
    </div>
  );
}
