'use client';
// Where the NFM agent runs: EKS nodes and standalone instances.
import Link from 'next/link';
import { Card } from '@/components/ui/Controls';
import { formatCount } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { Coverage } from '@/lib/types';

export default function CoverageCard({ coverage }: { coverage: Coverage | null }) {
  const { t } = useLanguage();
  const standalone = coverage?.standalone ?? [];
  const cells = coverage
    ? [
        ['overview.eksNodes', formatCount(coverage.eksNodeCount)],
        ['overview.standaloneAgents', formatCount(standalone.length)],
        ['agents.tagged', `${standalone.filter((s) => s.tagged).length}/${standalone.length}`],
        ['agents.policyAttached', `${standalone.filter((s) => s.policyAttached).length}/${standalone.length}`],
      ]
    : [];

  return (
    <Card
      testId="coverage-card"
      title={t('overview.coverage')}
      action={
        <Link href="/agents" className="text-xs font-medium text-ink/60 hover:underline dark:text-white/60">
          {t('nav.agents')}
        </Link>
      }
    >
      {coverage ? (
        <dl className="grid grid-cols-2 gap-3">
          {cells.map(([key, value]) => (
            <div key={key} className="rounded-card bg-white p-3 dark:bg-white/5">
              <dt className="text-[11px] text-ink/60 dark:text-white/60">{t(key)}</dt>
              <dd className="mt-0.5 text-lg font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-sm text-ink/60 dark:text-white/60">{t('common.collecting')}</p>
      )}
    </Card>
  );
}
