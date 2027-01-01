'use client';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { useClusterChoice } from '@/lib/hooks/useClusterChoice';
import { useClusters } from './ClusterContext';

/** For a page whose figures cannot follow the cluster that is chosen on the other pages. */
export default function AllClustersNote() {
  const { t } = useLanguage();
  const configured = useClusters();
  const { cluster } = useClusterChoice();
  return configured.length > 1 && cluster !== 'all' ? <p className="text-xs text-muted">{t('filter.allClusters')}</p> : null;
}
