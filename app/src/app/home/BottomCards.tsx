'use client';
// Collection status and agent coverage, the same for every role.
import { LensState } from '@/app/insights/tabs/shared';
import CollectionStatusCard from '@/components/cards/CollectionStatusCard';
import { Card } from '@/components/ui/Controls';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { KpisPayload } from '@/lib/overview-metrics';
import CoverageCard from './CoverageCard';

/** In place of a card's content while there is none: the failure or the skeleton. */
function Pending({ error }: { error: boolean }) {
  return <LensState loading error={error ? 'failed' : null}>{null}</LensState>;
}

export default function BottomCards({ current, cluster, failed }: {
  current: KpisPayload | null;
  /** The chosen cluster or 'all'. */
  cluster: string;
  failed: boolean;
}) {
  const { t } = useLanguage();
  // One collection and one inventory for the whole account.
  const basis = cluster === 'all' ? undefined : t('home.basis.allClusters');
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {current ? (
        <>
          <CollectionStatusCard status={current.status} basis={basis} />
          <CoverageCard coverage={current.coverage} basis={basis} />
        </>
      ) : (
        <>
          <Card title={t('overview.collection')}><Pending error={failed} /></Card>
          <Card title={t('overview.coverage')}><Pending error={failed} /></Card>
        </>
      )}
    </div>
  );
}
