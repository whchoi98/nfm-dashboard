'use client';
// The cluster control of every page. It is there from two clusters on. A cluster that was linked or
// saved stays listed when it is not collected (any more), so that the page says why it is empty and
// the choice can be left.
import { Boxes } from 'lucide-react';
import { useClusters } from '@/components/ClusterContext';
import { Select } from '@/components/ui/Controls';
import { useLanguage } from '@/lib/i18n/LanguageContext';

export default function ClusterSelect({ value, onChange, compact }: { value: string; compact?: boolean; onChange: (cluster: string) => void }) {
  const { t } = useLanguage();
  const clusters = useClusters();
  if (clusters.length < 2 && value === 'all') return null;
  return (
    <Select
      label={t('filter.cluster')}
      icon={compact ? Boxes : undefined}
      active={compact && value !== 'all'}
      value={value}
      onChange={onChange}
      options={[
        { value: 'all', label: t(compact ? 'filter.everyCluster' : 'filter.all') },
        ...clusters.map((c) => ({ value: c, label: c })),
        ...(value === 'all' || clusters.includes(value) ? [] : [{ value, label: t('filter.clusterGone', { name: value }) }]),
      ]}
    />
  );
}
