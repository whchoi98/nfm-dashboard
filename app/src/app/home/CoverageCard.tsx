'use client';
// Where the NFM agent runs: EKS nodes and standalone instances.
import Link from 'next/link';
import { Card } from '@/components/ui/Controls';
import { formatCount } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { Coverage } from '@/lib/types';

export default function CoverageCard({ coverage, basis }: { coverage: Coverage | null; /** What it covers, when the page is about less. */ basis?: string }) {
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
        <Link href="/agents" className="text-xs font-medium text-muted hover:underline">
          {t('nav.agents')}
        </Link>
      }
    >
      {basis ? <p className="mb-2 text-xs text-muted">{basis}</p> : null}
      {coverage ? (
        <dl className="grid grid-cols-2 gap-3">
          {cells.map(([key, value]) => (
            <div key={key}>
              <dt className="text-xs text-muted">{t(key)}</dt>
              <dd className="mt-0.5 text-lg font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-sm text-muted">{t('common.collecting')}</p>
      )}
    </Card>
  );
}
