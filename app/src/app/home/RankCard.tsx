'use client';
// A titled ranking with its own loading and error states.
import type { ComponentProps } from 'react';
import { LensState } from '@/app/insights/tabs/shared';
import Widget from '@/components/analytics/Widget';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import RankTable from './RankTable';

/** "p% of traffic has no …" under a ranking that leaves traffic out. */
export function useExcludedNote() {
  const { t } = useLanguage();
  return (key: string, share: number | null | undefined) => {
    const p = Math.round((share ?? 0) * 100);
    return p > 0 ? t(key, { p }) : undefined;
  };
}

export default function RankCard({
  title,
  testId,
  rows,
  error,
  basis,
  ...table
}: Omit<ComponentProps<typeof RankTable>, 'rows' | 'testId'> & {
  title: string;
  testId: string;
  /** null while there is no value to show. */
  rows: ComponentProps<typeof RankTable>['rows'] | null;
  error: string | null;
  basis?: string;
}) {
  return (
    <Widget title={title} testId={testId} className="min-w-0">
      {basis ? <p className="mb-2 text-xs text-ink/60 dark:text-white/60">{basis}</p> : null}
      <LensState loading={!rows} error={rows ? null : error}>
        <RankTable rows={rows ?? []} testId={`${testId}-table`} {...table} />
      </LensState>
    </Widget>
  );
}
